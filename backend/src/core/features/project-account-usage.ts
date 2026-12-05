import { readFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { Claude } from '../claude';
import { loginDir } from './project-account-store';

/**
 * Usage of one project account (#766), asked with the official `claude -p "/usage"`, which also
 * refreshes an expired login and spends no tokens.
 *
 * The command runs against a config folder of the account's own: with the shared one, the CLI's
 * short-lived usage cache would answer one account with another's numbers. The numbers are read
 * from the cache the command just wrote there, which carries exact reset times.
 */

const MIN_INTERVAL_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 25_000;

const lastAsked = new Map<string, number>();
const running = new Map<string, Promise<AccountUsageRead>>();

export interface AccountUsageRead {
  usage: Record<string, unknown> | null;
  fetchedAt: number | null;
}

function readCache(configDir: string): AccountUsageRead {
  try {
    const config = JSON.parse(readFileSync(join(configDir, '.claude.json'), 'utf-8')) as {
      cachedUsageUtilization?: { fetchedAtMs?: number; utilization?: Record<string, unknown> };
    };
    const cache = config.cachedUsageUtilization;
    return { usage: cache?.utilization ?? null, fetchedAt: cache?.fetchedAtMs ?? null };
  } catch {
    return { usage: null, fetchedAt: null };
  }
}

/** Windows the CLI reported during a chat, which are newer than the last question asked. */
const volunteered = new Map<string, AccountUsageRead>();

/** The newer of what was last asked and what a chat has since volunteered. */
function latest(configDir: string): AccountUsageRead {
  const asked = readCache(configDir);
  const live = volunteered.get(configDir);
  return live && (live.fetchedAt ?? 0) > (asked.fetchedAt ?? 0) ? live : asked;
}

interface Window { utilization?: number; resets_at?: string | null }

const SAME_RESET_MS = 5 * 60 * 1000;

/**
 * Within one window usage only grows, but the two sources round differently: a chat's signal can
 * read a point below what the server just answered. The higher of the two stands until the window
 * resets.
 */
function newer(before: Window | undefined, after: Window): Window {
  const same = Math.abs(Date.parse(before?.resets_at ?? '') - Date.parse(after.resets_at ?? '')) < SAME_RESET_MS;
  return same && (before!.utilization ?? 0) > (after.utilization ?? 0) ? before! : after;
}

/** Takes the usage a chat of [name] reported, without asking the server anything. */
export function ingestAccountUsage(name: string, windows: Record<string, unknown>): void {
  if (Object.keys(windows).length === 0) return;
  const configDir = join(loginDir(name), 'usage-config');
  const usage: Record<string, unknown> = { ...latest(configDir).usage };
  for (const [key, window] of Object.entries(windows)) usage[key] = newer(usage[key] as Window | undefined, window as Window);
  volunteered.set(configDir, { usage, fetchedAt: Date.now() });
}

async function ask(name: string, configDir: string, workingDir: string | undefined): Promise<AccountUsageRead> {
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const env = {
    ...(await Claude.authStripEnv(workingDir)),
    ANTHROPIC_API_KEY: undefined,
    ANTHROPIC_AUTH_TOKEN: undefined,
    CLAUDE_CONFIG_DIR: configDir,
    CLAUDE_SECURESTORAGE_CONFIG_DIR: loginDir(name),
  };
  await new Promise<void>((resolve) => {
    const proc = Claude.spawn(['-p', '/usage', '--no-session-persistence'], { stdio: 'ignore', env, cwd: configDir });
    const timer = setTimeout(() => Claude.killTree(proc), TIMEOUT_MS);
    const done = (): void => {
      clearTimeout(timer);
      resolve();
    };
    proc.once('close', done);
    proc.once('error', done);
  });
  return latest(configDir);
}

/** At most one question per account every five minutes: the server rate limits this lookup hard. */
export function readAccountUsage(name: string, workingDir?: string): Promise<AccountUsageRead> {
  const configDir = join(loginDir(name), 'usage-config');
  const pending = running.get(configDir);
  if (pending) return pending;
  if (Date.now() - (lastAsked.get(configDir) ?? 0) < MIN_INTERVAL_MS) return Promise.resolve(latest(configDir));
  lastAsked.set(configDir, Date.now());
  const run = ask(name, configDir, workingDir).finally(() => running.delete(configDir));
  running.set(configDir, run);
  return run;
}
