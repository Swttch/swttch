/** A session with no transcript yet is a new one, so asking for its prompts is a DEBUG line (#723). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { loadPromptChain } from '../loadSessionMessages';

describe('the prompt chain of a session with no transcript yet', () => {
  let dir: string;

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('is empty and prints no error', async () => {
    dir = await mkdtemp(join(tmpdir(), 'ccg-723-'));
    vi.stubEnv('CLAUDE_CONFIG_DIR', dir);
    vi.stubEnv('CCG_LOG_LEVEL', 'log');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(loadPromptChain(join(dir, 'project'), 'not-written-yet')).resolves.toEqual([]);

    expect(error).not.toHaveBeenCalled();
  });
});
