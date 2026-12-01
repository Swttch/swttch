import { describe, expect, it } from 'vitest';
import { VISUAL_MESSAGE, visualPageDocument, visualShellDocument } from '../visualDocument';
import { buildVisualTheme } from '../visualTheme';

const theme = buildVisualTheme(() => '', true, 'serif');
const shell = new DOMParser().parseFromString(visualShellDocument(theme), 'text/html');

/** The wrapper's own script, run with this test's stand-ins for the chat and for the visual's frame. */
function relay() {
  const script = shell.querySelector('script')!.textContent!;
  const toChat: unknown[] = [];
  const toVisual: unknown[] = [];
  const chat = { postMessage: (message: unknown) => toChat.push(message) };
  const visual = { postMessage: (message: unknown) => toVisual.push(message) };
  const listeners: Array<(event: unknown) => void> = [];
  const win = { addEventListener: (_type: string, listener: (event: unknown) => void) => listeners.push(listener) };
  const doc = { documentElement: { style: {} as Record<string, string> }, querySelector: () => ({ contentWindow: visual }) };
  new Function('window', 'parent', 'document', script)(win, chat, doc);
  const send = (source: unknown, data: unknown) => listeners.forEach((listener) => listener({ source, data }));
  return { send, chat, visual, toChat, toVisual, style: doc.documentElement.style };
}

describe('the page around a visual', () => {
  // A frame may load another address into itself whatever its own policy says; only the page around it can forbid it.
  it('forbids the frame in it to load any address', () => {
    const policy = shell.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute('content');
    // Only this: the frame inside takes the policy of this page on top of its own, so anything more would cut its libraries.
    expect(policy).toBe("frame-src 'none'");
  });

  // JetBrains' browser crashes when a page's policy blocks a frame, so there the IDE cancels the load instead.
  it('leaves the loading of frames to a host that cancels it itself, with no policy that blocks one', () => {
    const hosted = new DOMParser().parseFromString(visualShellDocument(theme, '', 'host'), 'text/html');
    expect(hosted.querySelector('meta[http-equiv="Content-Security-Policy"]')).toBeNull();
    const page = hosted.querySelector('iframe')!.getAttribute('srcdoc')!;
    expect(page).toBe(visualPageDocument(theme, 'host'));
    expect(page).toContain('frame-src * data: blob:');
    // Everything else the visual may not reach stays as it is.
    expect(page).toContain("default-src 'none'");
    expect(visualPageDocument(theme)).not.toContain('frame-src');
  });

  it('holds the visual in a sandboxed frame of its own', () => {
    const frames = shell.querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    expect(frames[0].getAttribute('sandbox')).toBe('allow-scripts');
    expect(frames[0].getAttribute('srcdoc')).toBe(visualPageDocument(theme));
  });

  it('passes the chat what the visual says, and the visual what the chat says', () => {
    const { send, chat, visual, toChat, toVisual } = relay();
    const size = { mark: VISUAL_MESSAGE, type: 'size', height: 10 };
    const code = { mark: VISUAL_MESSAGE, type: 'code', code: '<p>x</p>', done: true };
    send(visual, size);
    send(chat, code);
    expect(toChat).toEqual([size]);
    expect(toVisual).toEqual([code]);
  });

  it('passes nothing from anywhere else, and nothing that is not marked', () => {
    const { send, chat, visual, toChat, toVisual } = relay();
    send({}, { mark: VISUAL_MESSAGE, type: 'prompt', text: 'x' });
    send(visual, { type: 'prompt', text: 'x' });
    send(chat, null);
    expect(toChat).toEqual([]);
    expect(toVisual).toEqual([]);
  });

  it('follows a change of theme itself, so the frame inside stays clear', () => {
    const { send, chat, style } = relay();
    send(chat, { mark: VISUAL_MESSAGE, type: 'theme', theme: { dark: false, vars: {} } });
    expect(style.colorScheme).toBe('light');
  });
});
