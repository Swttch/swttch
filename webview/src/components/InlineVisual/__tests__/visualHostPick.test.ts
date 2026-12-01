import { afterEach, describe, expect, it } from 'vitest';
import { VISUAL_MESSAGE, visualPageDocument } from '../visualDocument';
import { buildVisualTheme } from '../visualTheme';

/** The frame's script as it is written for a host that opens the file window itself (JetBrains). */
const page = visualPageDocument(buildVisualTheme(() => '', true, 'serif'), 'host');
const runtime = /<script>([\s\S]*)<\/script><\/body>/.exec(page)![1];

const posted: Array<Record<string, any>> = [];
let deliver: (data: Record<string, unknown>) => void;
{
  document.body.innerHTML = '<div id="ccg-visual-root"></div>';
  const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
  const listeners: Array<(event: unknown) => void> = [];
  const win = {
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === 'message') listeners.push(listener);
    },
  } as Record<string, unknown>;
  new Function('window', 'parent', runtime)(win, parent);
  deliver = (data) => listeners.forEach((listener) => listener({ source: parent, data: { mark: VISUAL_MESSAGE, ...data } }));
}

const FORM = `<form class="elicit"><div class="elicit-header"><span>Receipt</span></div><div class="elicit-body">
  <div class="elicit-files" data-name="first"><label class="elicit-dropzone"><span>Choose</span><input type="file"></label></div>
  <div class="elicit-files" data-name="more"><label class="elicit-dropzone"><span>Choose</span><input type="file" multiple></label></div>
  </div><div class="elicit-footer"><button type="button" class="elicit-submit">Continue</button></div></form>`;

const draw = () => {
  deliver({ type: 'code', code: '', done: false });
  deliver({ type: 'code', code: FORM, done: true });
  posted.length = 0;
};
const groups = () => [...document.querySelectorAll('.elicit-files')];

afterEach(() => deliver({ type: 'code', code: '', done: false }));

describe('a file field where the host opens the file window', () => {
  it('asks the host for files instead of opening the browser window', () => {
    draw();
    const input = groups()[1].querySelector('input')!;
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    input.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(posted).toEqual([{ mark: VISUAL_MESSAGE, type: 'pickFiles', field: 1, multiple: true }]);
  });

  it('asks once for a click on the box around it, saying it takes one file', () => {
    draw();
    groups()[0].querySelector('span')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(posted).toEqual([{ mark: VISUAL_MESSAGE, type: 'pickFiles', field: 0, multiple: false }]);
  });

  it('shows what the host picked and sends it with the answers', () => {
    draw();
    deliver({ type: 'picked', field: 1, files: [{ name: 'photo.png', path: 'C:/a/photo.png' }, { name: 'memo.txt', path: 'C:/a/memo.txt' }] });
    expect([...groups()[1].querySelectorAll('.elicit-file-names span')].map((chip) => chip.textContent)).toEqual(['photo.png', 'memo.txt']);
    document.querySelector('.elicit-submit')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(posted[posted.length - 1]).toMatchObject({
      type: 'answers',
      text: 'Receipt — More: photo.png (attached), memo.txt (attached)',
      files: [{ name: 'photo.png', path: 'C:/a/photo.png' }, { name: 'memo.txt', path: 'C:/a/memo.txt' }],
    });
  });

  it('asks for nothing once the form is sent', () => {
    draw();
    deliver({ type: 'answered' });
    groups()[0].querySelector('input')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(posted.filter((message) => message.type === 'pickFiles')).toEqual([]);
  });
});
