import { afterEach, describe, expect, it, vi } from 'vitest';
import { VISUAL_MESSAGE, visualPageDocument } from '../visualDocument';
import { buildVisualTheme } from '../visualTheme';

/**
 * The frame's own script, run against this test's document the way the frame runs it against its own: the page it
 * is written into, with `parent` the window that holds it (here, the same one).
 */
const shell = visualPageDocument(buildVisualTheme(() => '', true, 'serif'));
const runtime = /<script>([\s\S]*)<\/script><\/body>/.exec(shell)![1];

function start() {
  document.body.innerHTML = '<div id="ccg-visual-root"></div>';
  const posted: Array<Record<string, unknown>> = [];
  const listeners: Array<(event: unknown) => void> = [];
  const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
  const win = {
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === 'message') listeners.push(listener);
    },
  } as Record<string, unknown>;
  new Function('window', 'parent', runtime)(win, parent);
  const send = (code: string, done: boolean) =>
    listeners.forEach((listener) => listener({ source: parent, data: { mark: VISUAL_MESSAGE, type: 'code', code, done } }));
  return { posted, send, win, root: document.getElementById('ccg-visual-root') as HTMLElement };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the frame script', () => {
  it('says it is ready', () => {
    expect(start().posted[0]).toEqual({ mark: VISUAL_MESSAGE, type: 'ready' });
  });

  it('keeps what is drawn as more code arrives, without starting its fade again', () => {
    const { send, root } = start();
    send('<div class="card"><p>one</p>', false);
    const card = root.firstElementChild as HTMLElement;
    const changed = vi.fn();
    const watch = new MutationObserver(changed);
    watch.observe(card, { attributes: true });
    send('<div class="card"><p>one</p><p>two</p></div>', false);
    const records = watch.takeRecords();
    watch.disconnect();
    expect(root.firstElementChild).toBe(card);
    expect(card.textContent).toBe('onetwo');
    expect(card.className).toBe('card ccg-new');
    expect(records).toEqual([]);
  });

  // A script runs when it is put into the page as a new element; one that only arrived as markup never does.
  // This test's document runs no scripts, so what is checked is that new element: when it is made, and how often.
  it('puts the scripts in to run once, and only when the code is whole', () => {
    const { send, root } = start();
    const code = '<p>x</p><script>1</script>';
    send(code, false);
    const asMarkup = root.querySelector('script');
    send(code, false);
    expect(root.querySelector('script')).toBe(asMarkup);
    send(code, true);
    const toRun = root.querySelector('script');
    expect(toRun).not.toBe(asMarkup);
    send(code, true);
    expect(root.querySelector('script')).toBe(toRun);
  });

  it('ignores a message that is not from the page holding it', () => {
    const { root, win } = start();
    expect(typeof win.sendPrompt).toBe('function');
    window.dispatchEvent(new MessageEvent('message', { data: { mark: VISUAL_MESSAGE, type: 'code', code: '<p>x</p>', done: true } }));
    expect(root.innerHTML).toBe('');
  });
});
