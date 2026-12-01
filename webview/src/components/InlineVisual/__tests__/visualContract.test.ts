import { describe, expect, it } from 'vitest';
// @ts-expect-error the webview is typed for a browser; the test runner is Node and has it.
import { readFileSync } from 'node:fs';
import { standaloneVisualDocument, VISUAL_FRAME_NAME, visualPageDocument } from '../visualDocument';
import { buildVisualTheme, VISUAL_RAMPS } from '../visualTheme';
import { visualFileName } from '../visualActions';

/**
 * `read_me` (the backend's guide) tells Claude which variables and classes its code may use, and the frame here is
 * what provides them. The guide is read as text, so a name added there and not here fails.
 */
// Read from the webview folder, which is where its tests run.
const guide: string = readFileSync('../backend/src/core/inline-visuals/guide.ts', 'utf8');

describe('the contract between read_me and the frame', () => {
  const theme = buildVisualTheme(() => '', true, 'sans-serif');
  const shell = visualPageDocument(theme);

  it('provides every CSS variable the guide names', () => {
    const named = [...new Set<string>(guide.match(/--[a-z]+(?:-[a-z0-9]+)*/g) ?? [])];
    expect(named.length).toBeGreaterThan(20);
    expect(named.filter((name) => !(name in theme.vars))).toEqual([]);
  });

  it('styles every class and hue the guide names', () => {
    for (const name of ['t', 'ts', 'th', 'box', 'node', 'arr', 'leader', 'sr-only']) expect(shell).toContain(`.${name}`);
    const hues = [...new Set<string>(guide.match(/\bc-[a-z]+/g) ?? [])].map((hue) => hue.slice(2));
    expect(hues.sort()).toEqual(Object.keys(VISUAL_RAMPS).sort());
    for (const hue of hues) expect(shell).toContain(`.c-${hue} > rect`);
  });

  it('allows the libraries the guide names and no other host', () => {
    for (const host of ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com', 'esm.sh']) {
      expect(guide).toContain(host);
      expect(shell).toContain(`https://${host}`);
    }
    expect(shell).toContain("default-src 'none'");
    expect(shell).toContain("form-action 'none'");
  });

  it('takes the text colour and the page from the IDE when it has them', () => {
    const read = (name: string) => ({ '--ccg-ide-editor-fg-rgb': '1 2 3', '--surface-base': 'rgb(9 9 9)' })[name] ?? '';
    const ide = buildVisualTheme(read, true, '');
    expect(ide.vars['--text-primary']).toBe('rgb(1 2 3)');
    expect(ide.vars['--ccg-page']).toBe('rgb(9 9 9)');
  });
});

describe('the contract with the IDE', () => {
  // The IDE knows a visual's frames by this name, and cancels what they try to load.
  it('names the frame as the IDE looks for it', () => {
    const panel: string = readFileSync('../src/main/kotlin/com/github/yhk1038/claudecodegui/toolwindow/ClaudeCodePanel.kt', 'utf8');
    expect(panel).toContain(`VISUAL_FRAME_NAME = "${VISUAL_FRAME_NAME}"`);
  });
});

describe('a downloaded visual', () => {
  it('is a page of its own with the code in place', () => {
    const html = standaloneVisualDocument('<p>chart</p>', 'monthly', buildVisualTheme(() => '', false, 'serif'));
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<title>monthly</title>');
    expect(html).toContain('<p>chart</p>');
  });

  it('is named after the visual, without what a file system will not take', () => {
    expect(visualFileName('a/b:c*d')).toBe('a_b_c_d.html');
    expect(visualFileName('')).toBe('visual.html');
  });
});
