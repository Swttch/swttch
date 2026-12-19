import { spawn } from 'child_process';
import { consoleSafeExecOptions } from './console-safe';

export interface OwnSessionExecOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeout: number;
  maxBuffer?: number;
  signal?: AbortSignal;
}

/** The error `execFile` reports, so callers classify a failure the same way for both. */
export interface OwnSessionExecError extends Error {
  code?: number | string | null;
  killed?: boolean;
  signal?: NodeJS.Signals | null;
  cmd?: string;
}

/** What `execFile` allows per stream when the caller names no limit. */
const DEFAULT_MAX_BUFFER = 1024 * 1024;

/**
 * Run a unix command in a session of its own and capture its output. Same callback as `execFile`.
 *
 * It exists for interactive shells (`$SHELL -l -i -c`). An interactive shell takes over job control
 * on the terminal it inherited, and a backend whose IDE was started from a Linux desktop or from a
 * terminal does have one. When another group holds that terminal, bash before 5.0 and dash ask for
 * it in a loop with no end: a full core per shell, and a SIGTTIN to the whole desktop session on
 * every turn (#826). Two lookups started together are enough to get there. A new session has no
 * controlling terminal, so the shell finds no job control to take and just runs the command, with
 * the user's startup files still read.
 *
 * `execFile` cannot do this: it drops `detached`. It also cannot end such a shell, because an
 * interactive shell ignores SIGTERM and `execFile` keeps waiting for the exit. Here the time limit
 * and an abort SIGKILL the whole group, and the callback fires without waiting for the streams.
 */
export function execInOwnSession(
  file: string,
  args: string[],
  options: OwnSessionExecOptions,
  callback: (err: OwnSessionExecError | null, stdout: string, stderr: string) => void,
): void {
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER;
  const cmd = [file, ...args].join(' ');
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let settled = false;

  const child = spawn(file, args, {
    cwd: options.cwd,
    env: options.env,
    detached: true,
    // Nothing is ever written to it, and a startup file that reads must not wait for input.
    stdio: ['ignore', 'pipe', 'pipe'],
    ...consoleSafeExecOptions(),
  });

  const settle = (err: OwnSessionExecError | null): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
    child.stdout.destroy();
    child.stderr.destroy();
    callback(err, Buffer.concat(stdout).toString(), Buffer.concat(stderr).toString());
  };

  const failure = (details: Partial<OwnSessionExecError>): OwnSessionExecError =>
    Object.assign(new Error(`Command failed: ${cmd}\n${Buffer.concat(stderr).toString()}`), { cmd, ...details });

  const settleByExit = (code: number | null, signal: NodeJS.Signals | null): void =>
    settle(code === 0 ? null : failure({ code, signal, killed: false }));

  const killAndSettle = (details: Partial<OwnSessionExecError> = {}): void => {
    if (settled) return;
    if (child.exitCode !== null || child.signalCode !== null) {
      // The shell is done. Only something its startup files left running still holds the output
      // open, and that is the user's own process (an ssh-agent, say), so it is not ours to kill.
      settleByExit(child.exitCode, child.signalCode);
      return;
    }
    try {
      if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
    settle(failure({ code: null, signal: 'SIGKILL', killed: true, ...details }));
  };

  const onAbort = (): void => killAndSettle({ code: 'ABORT_ERR' });
  const timer = setTimeout(() => killAndSettle(), options.timeout);

  const collect = (chunks: Buffer[]) => {
    let size = 0;
    return (chunk: Buffer): void => {
      size += chunk.length;
      chunks.push(chunk);
      if (size > maxBuffer) killAndSettle({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
    };
  };
  child.stdout.on('data', collect(stdout));
  child.stderr.on('data', collect(stderr));
  child.on('error', (err) => settle(err));
  child.on('close', settleByExit);

  if (options.signal?.aborted) onAbort();
  else options.signal?.addEventListener('abort', onAbort, { once: true });
}
