/**
 * Before `PORT:` the IDE records unmarked stdout at INFO, so a debug line printed
 * during boot carries a `DEBUG:` mark until the port is announced (#723).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { Logger } from '../logger';

const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;

describe('debug lines printed during boot', () => {
  let dir: string;
  let saved: Pick<Console, (typeof METHODS)[number]>;
  let printed: unknown[][];
  let logger: Logger;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ccg-723-'));
    saved = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
    printed = [];
    console.debug = vi.fn((...args: unknown[]) => { printed.push(args); });
    console.log = vi.fn((...args: unknown[]) => { printed.push(args); });
    logger = new Logger(dir);
    await logger.init();
    logger.interceptConsole();
  });

  afterEach(async () => {
    Object.assign(console, saved);
    await logger.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('marks every line of a debug message until the port is announced', () => {
    logger.markDebugLines(true);
    console.debug('[node-backend]', 'first\nsecond');

    expect(printed).toEqual([['DEBUG:[node-backend] first\nDEBUG:second']]);
  });

  it('leaves other levels and later debug lines as they are', () => {
    logger.markDebugLines(true);
    console.log('[node-backend]', 'ordinary');
    logger.markDebugLines(false);
    console.debug('[node-backend]', 'after the port');

    expect(printed).toEqual([['[node-backend]', 'ordinary'], ['[node-backend]', 'after the port']]);
  });
});
