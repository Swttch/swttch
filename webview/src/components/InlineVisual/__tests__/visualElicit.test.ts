import { afterEach, describe, expect, it } from 'vitest';
import type { LoadedMessageDto } from '@/types';
import { answeredSince } from '../visualAnswers';
import { visualPageDocument } from '../visualDocument';
import { ELICIT_SKIPPED } from '../visualElicit';
import { VISUAL_MESSAGE } from '../visualDocument';
import { buildVisualTheme } from '../visualTheme';

const shell = visualPageDocument(buildVisualTheme(() => '', true, 'serif'));
const runtime = /<script>([\s\S]*)<\/script><\/body>/.exec(shell)![1];

/** The frame script runs once against this document: its listeners are on the document, which outlives a test. */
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

const FORM = `<form class="elicit">
  <div class="elicit-header"><span>Trip details</span></div>
  <div class="elicit-body">
    <div class="elicit-group">
      <div class="elicit-pills" data-name="travellers" data-multi="false">
        <button type="button" class="elicit-pill" data-value="Solo">Solo</button>
        <button type="button" class="elicit-pill" data-value="Other" data-other>Other</button>
      </div>
      <input type="text" class="elicit-other" data-for="travellers" hidden>
    </div>
    <div class="elicit-pills" data-name="food_type" data-multi="true">
      <button type="button" class="elicit-pill" data-value="Vegan">Vegan</button>
      <button type="button" class="elicit-pill" data-value="Local">Local</button>
    </div>
    <textarea class="elicit-textarea" data-name="notes_text"></textarea>
    <div class="elicit-files" data-name="ticket"><label class="elicit-dropzone"><input type="file" multiple></label></div>
  </div>
  <div class="elicit-footer">
    <button type="button" class="elicit-skip">Skip</button>
    <button type="button" class="elicit-submit">Continue</button>
  </div>
</form>`;

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector(selector) as unknown as T;
const click = (selector: string) => $(selector).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const draw = () => {
  deliver({ type: 'code', code: '', done: false });
  deliver({ type: 'code', code: FORM, done: true });
  posted.length = 0;
};

afterEach(() => {
  deliver({ type: 'code', code: '', done: false });
});

describe('a question form', () => {
  it('keeps one choice of a single group and all of a group that takes several', () => {
    draw();
    click('[data-value=Solo]');
    click('[data-value=Other]');
    click('[data-value=Vegan]');
    click('[data-value=Local]');
    expect($('[data-value=Solo]').getAttribute('aria-pressed')).toBe('false');
    expect($('[data-value=Local]').getAttribute('aria-pressed')).toBe('true');
    expect($('[data-value=Vegan]').getAttribute('aria-pressed')).toBe('true');
    expect($('.elicit-other').hidden).toBe(false);
  });

  it('sends the answers as one message in the wording read_me states, with the picked files, and locks', () => {
    draw();
    click('[data-value=Other]');
    $<HTMLInputElement>('.elicit-other').value = 'Two friends';
    click('[data-value=Vegan]');
    click('[data-value=Local]');
    $<HTMLTextAreaElement>('.elicit-textarea').value = 'window seat\nplease';
    const file = new File(['x'], 'ticket.pdf', { type: 'application/pdf' });
    const input = $<HTMLInputElement>('input[type=file]');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    click('.elicit-submit');
    const answers = posted.filter((message) => message.type === 'answers');
    expect(answers).toHaveLength(1);
    expect(answers[0].text).toBe(
      'Trip details — Travellers: Other · Travellers (other): Two friends · Food type: Vegan, Local · Notes: window seat / please · Ticket: ticket.pdf (attached)',
    );
    expect(answers[0].files).toEqual([file]);
    click('.elicit-submit');
    expect(posted.filter((message) => message.type === 'answers')).toHaveLength(1);
    expect($<HTMLButtonElement>('[data-value=Vegan]').disabled).toBe(true);
  });

  it('puts a long text under its own fold, whole', () => {
    draw();
    const long = `${'a'.repeat(150)}\n${'b'.repeat(100)}`;
    $<HTMLTextAreaElement>('.elicit-textarea').value = long;
    click('.elicit-submit');
    expect(posted.find((message) => message.type === 'answers')!.text).toBe(
      `Trip details — Notes: (251 chars — see below)\n\n--- Full content ---\nNotes:\n${long}`,
    );
  });

  it('sends nothing when nothing is answered, and says so when skipped', () => {
    draw();
    click('.elicit-submit');
    expect(posted.filter((message) => message.type !== 'size')).toEqual([]);
    click('.elicit-skip');
    expect(posted.filter((message) => message.type === 'prompt').map((message) => message.text)).toEqual([ELICIT_SKIPPED]);
  });

  it('cannot be answered once the chat says it was', () => {
    draw();
    deliver({ type: 'answered' });
    click('[data-value=Solo]');
    click('.elicit-submit');
    expect($('[data-value=Solo]').getAttribute('aria-pressed')).toBeNull();
    expect(posted.filter((message) => message.type === 'answers')).toEqual([]);
  });
});

describe('answeredSince', () => {
  const call = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1' }] } } as unknown as LoadedMessageDto;
  const result = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } } as unknown as LoadedMessageDto;
  const send = { type: 'user', message: { content: 'Trip details — Travellers: Solo' } } as unknown as LoadedMessageDto;

  it('is true only when the person sent something after the call', () => {
    expect(answeredSince([send, call, result], 't1')).toBe(false);
    expect(answeredSince([call, result, send], 't1')).toBe(true);
    expect(answeredSince([send], 't1')).toBe(false);
    expect(answeredSince(undefined, 't1')).toBe(false);
  });
});
