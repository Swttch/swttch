import { describe, expect, it, vi, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { handleCommitMessageRequest } from '../commit-message-route';

const claudeMocks = vi.hoisted(() => ({
  spawnAuthed: vi.fn(),
  killTree: vi.fn(),
}));

vi.mock('../../core/claude', () => ({
  Claude: {
    spawnAuthed: (...args: unknown[]) => claudeMocks.spawnAuthed(...args),
    killTree: (...args: unknown[]) => claudeMocks.killTree(...args),
  },
}));

/** A CLI that never answers, so only a cancellation can end the request. */
function silentCli(): EventEmitter {
  const proc = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    stdin: { on: () => void; end: () => void };
  };
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.stdin = { on: () => undefined, end: () => undefined };
  return proc;
}

describe('commit message request cancellation', () => {
  beforeEach(() => vi.clearAllMocks());

  // Through the route's own default generator, which is what the server runs.
  it('stops the running CLI when the IDE drops the request', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ccg-commit-message-cancel-'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      execFileSync('git', ['init'], { cwd: root });
      writeFileSync(join(root, 'new.txt'), 'New content\n');
      const proc = silentCli();
      claudeMocks.spawnAuthed.mockResolvedValueOnce(proc);
      const controller = new AbortController();

      const pending = handleCommitMessageRequest(
        JSON.stringify({ workingDir: root, selectedPaths: ['new.txt'] }),
        undefined,
        root,
        controller.signal,
      );
      await vi.waitFor(() => expect(claudeMocks.spawnAuthed).toHaveBeenCalled(), { timeout: 10_000 });
      await new Promise((resolve) => setTimeout(resolve, 20));
      controller.abort();

      const result = await pending;
      expect(claudeMocks.killTree).toHaveBeenCalledWith(proc);
      expect(result.status).toBe(500);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 15_000);
});
