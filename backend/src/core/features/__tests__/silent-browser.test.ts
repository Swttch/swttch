import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readFileSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { writeSilentBrowser } from '../silent-browser';

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('writeSilentBrowser (#766)', () => {
  it('writes a program that does nothing, inside the folder it was given', () => {
    dir = mkdtempSync(join(tmpdir(), 'silent-browser-'));
    const file = writeSilentBrowser(dir);
    expect(dirname(file)).toBe(dir);
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf-8')).toMatch(/exit/);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o111).not.toBe(0);
  });
});
