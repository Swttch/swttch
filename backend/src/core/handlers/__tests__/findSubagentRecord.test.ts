import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'fs/promises';
import { join } from 'path';
import { realpathSync } from 'fs';
import * as os from 'os';

/**
 * A backgrounded agent's output file lives in the runtime directory under the tmp root, which is cleared. Its record
 * is also kept beside its session for good, so a lookup that names the session still finds an agent that is long gone
 * from the tmp root.
 */
describe('findBackgroundTaskOutputPath: the record kept beside the session', () => {
  let root: string;

  beforeEach(async () => {
    root = realpathSync(await mkdtemp(join(os.tmpdir(), 'fsr-test-')));
    // Both roots are made to be empty of any runtime directory, so only the session's own record can answer.
    vi.stubEnv('CLAUDE_CODE_TMPDIR', join(root, 'tmp'));
    vi.stubEnv('CLAUDE_CONFIG_DIR', join(root, 'config'));
    vi.resetModules();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  async function writeRecord(sessionId: string, agentId: string): Promise<string> {
    const dir = join(root, 'config', 'projects', '-work-proj', sessionId, 'subagents');
    await mkdir(dir, { recursive: true });
    const file = join(dir, `agent-${agentId}.jsonl`);
    await writeFile(file, '{"type":"user"}\n');
    return file;
  }

  it('finds an agent that the runtime directory no longer holds, by its session', async () => {
    const file = await writeRecord('sess1', 'abc123');
    const { findBackgroundTaskOutputPath } = await import('../findBackgroundTaskOutputPath');

    const result = await findBackgroundTaskOutputPath({ taskId: 'abc123', workingDir: '/work/proj', sessionId: 'sess1' });

    expect(result).toEqual({ path: file });
  });

  it('finds nothing when the session is not named', async () => {
    await writeRecord('sess1', 'abc123');
    const { findBackgroundTaskOutputPath } = await import('../findBackgroundTaskOutputPath');

    expect(await findBackgroundTaskOutputPath({ taskId: 'abc123', workingDir: '/work/proj' })).toEqual({ path: null });
  });

  it('finds nothing for another agent, or for an agent of another project', async () => {
    await writeRecord('sess1', 'abc123');
    const { findBackgroundTaskOutputPath } = await import('../findBackgroundTaskOutputPath');

    expect(await findBackgroundTaskOutputPath({ taskId: 'zzz', workingDir: '/work/proj', sessionId: 'sess1' })).toEqual({ path: null });
    expect(await findBackgroundTaskOutputPath({ taskId: 'abc123', workingDir: '/work/other', sessionId: 'sess1' })).toEqual({ path: null });
  });

  // A forked conversation carries the calls but not the records: those stay beside the session they ran in.
  it('finds an agent recorded by the session this one was forked from', async () => {
    const file = await writeRecord('sess1', 'abc123');
    await writeRecord('sess0', 'other');
    const { findBackgroundTaskOutputPath } = await import('../findBackgroundTaskOutputPath');

    const result = await findBackgroundTaskOutputPath({ taskId: 'abc123', workingDir: '/work/proj', sessionId: 'forked' });

    expect(result).toEqual({ path: file });
  });

  it('takes the named session over another that holds a record of the same agent', async () => {
    await writeRecord('sess1', 'abc123');
    const named = await writeRecord('sess2', 'abc123');
    const { findBackgroundTaskOutputPath } = await import('../findBackgroundTaskOutputPath');

    expect(await findBackgroundTaskOutputPath({ taskId: 'abc123', workingDir: '/work/proj', sessionId: 'sess2' })).toEqual({ path: named });
  });

  /** The file the runtime directory holds for a task, as the CLI lays it out outside Windows. */
  async function writeRuntimeFile(taskId: string, content: string): Promise<string> {
    const dir = join(root, 'tmp', 'claude-1000', '-work-proj', 'run1', 'tasks');
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${taskId}.output`);
    await writeFile(file, content);
    return file;
  }

  /** The runtime directory is only looked in outside Windows, and by uid. */
  function asPosix(): () => void {
    const originals = (['platform', 'getuid'] as const).map((key) => [key, Object.getOwnPropertyDescriptor(process, key)] as const);
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    Object.defineProperty(process, 'getuid', { value: () => 1000, configurable: true });
    return () => {
      for (const [key, original] of originals) {
        if (original) Object.defineProperty(process, key, original);
        else Reflect.deleteProperty(process, key);
      }
    };
  }

  // On Windows the CLI leaves the runtime file empty and writes the agent only into its record (#782), so the file
  // that is there is not the one to read.
  it('answers with the record when the runtime directory also holds a file for the agent', async () => {
    const record = await writeRecord('sess1', 'abc123');
    await writeRuntimeFile('abc123', '');
    const restore = asPosix();
    try {
      const { findBackgroundTaskOutputPath } = await import('../findBackgroundTaskOutputPath');
      const result = await findBackgroundTaskOutputPath({ taskId: 'abc123', workingDir: '/work/proj', sessionId: 'sess1' });
      expect(result).toEqual({ path: record });
    } finally {
      restore();
    }
  });

  it('answers with the runtime file for a task the session keeps no record of', async () => {
    const file = await writeRuntimeFile('bash123', 'log line\n');
    const restore = asPosix();
    try {
      const { findBackgroundTaskOutputPath } = await import('../findBackgroundTaskOutputPath');
      const result = await findBackgroundTaskOutputPath({ taskId: 'bash123', workingDir: '/work/proj', sessionId: 'sess1' });
      expect(result).toEqual({ path: file });
    } finally {
      restore();
    }
  });

  it('refuses ids that could walk out of the session folder', async () => {
    const { findBackgroundTaskOutputPath } = await import('../findBackgroundTaskOutputPath');

    expect(await findBackgroundTaskOutputPath({ taskId: 'abc', workingDir: '/work/proj', sessionId: '../x' })).toEqual({ path: null });
  });
});
