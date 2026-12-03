/**
 * The changed-lines box must follow the palette (issue #805): its colors were once
 * the dark ones written into the components, so a light chat drew dark text on dark
 * green. jsdom resolves no Tailwind class or `var()`, so this reads the sources.
 */
import { describe, it, expect } from 'vitest';
import css from '../../index.css?raw';
import transcriptBox from '../../pages/ChatPage/transcript/FileChangeDetail.tsx?raw';
import permissionBox from '../../pages/ChatPage/PermissionBanner/PermissionDiffBlock.tsx?raw';

const TOKENS = ['add-bg', 'del-bg', 'add-bar', 'del-bar', 'del-bar-alt', 'add-chip', 'del-chip'].map((n) => `--change-${n}`);

/** The body of the `:root`/`.dark` block that declares the change-box tokens. */
function palette(selector: ':root' | '.dark'): string {
  const body = [...css.matchAll(new RegExp(`^${selector.replace('.', '\\.')} \\{\\n([\\s\\S]*?)\\n\\}`, 'gm'))]
    .map((match) => match[1])
    .find((text) => text.includes('--change-add-bg'));
  if (!body) throw new Error(`no ${selector} block declares the change-box colors`);
  return body;
}

/** A row, bar or chip color spelled out in a component instead of taken from the palette. */
const LITERAL_BACKGROUND = /(?:bg-\[|background:)[^\]'"`]*rgb\(/;

describe('change box colors (issue #805)', () => {
  it.each([':root', '.dark'] as const)('declares every token in %s', (selector) => {
    for (const token of TOKENS) expect(palette(selector)).toContain(`${token}:`);
  });

  it('gives the light palette other row colors than the dark one', () => {
    const value = (selector: ':root' | '.dark', token: string) => palette(selector).match(new RegExp(`${token}:\\s*([^;]+);`))?.[1];
    for (const token of ['--change-add-bg', '--change-del-bg']) expect(value(':root', token)).not.toBe(value('.dark', token));
  });

  it.each([
    ['transcript', transcriptBox],
    ['permission card', permissionBox],
  ])('draws the %s box from the palette', (_name, source) => {
    expect(source).not.toMatch(LITERAL_BACKGROUND);
    for (const token of TOKENS) expect(source).toContain(`var(${token})`);
  });
});
