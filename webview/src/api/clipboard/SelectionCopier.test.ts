import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SelectionCopier } from './SelectionCopier';

let detach: () => void;
/** What each copy found selected, in order. */
let copied: string[];
let execCommand: ReturnType<typeof vi.fn>;

function press() {
  document.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true }));
}

function release(button = 0) {
  document.dispatchEvent(new MouseEvent('pointerup', { button, bubbles: true }));
  vi.advanceTimersByTime(50);
}

/** Highlight [word] in the element with [id], and tell the page as the browser does. */
function highlight(word: string, id = 'answer') {
  const node = document.getElementById(id)!.firstChild as Text;
  const start = node.data.indexOf(word);
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, start + word.length);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
}

function dropHighlight() {
  window.getSelection()!.removeAllRanges();
  document.dispatchEvent(new Event('selectionchange'));
}

function rest() {
  vi.advanceTimersByTime(1000);
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = `
    <div id="chat"><p id="answer">alpha beta gamma   </p><p id="second">delta</p>
      <div id="editor" contenteditable="true">draft text</div><textarea id="field">typed text</textarea></div>
    <p id="outside">elsewhere</p>`;
  copied = [];
  execCommand = vi.fn(() => {
    copied.push(window.getSelection()!.toString());
    return true;
  });
  document.execCommand = execCommand as unknown as Document['execCommand'];
  detach = new SelectionCopier(document, () => document.getElementById('chat')).attach();
});

afterEach(() => {
  detach();
  window.getSelection()?.removeAllRanges();
  vi.useRealTimers();
});

describe('SelectionCopier with the mouse', () => {
  it('copies the highlighted text once, when the button is released', () => {
    press();
    highlight('alpha');
    highlight('alpha beta');
    rest();
    expect(copied).toEqual([]);

    release();
    rest();

    expect(copied).toEqual(['alpha beta']);
    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it('copies the same text again when it is highlighted again', () => {
    press();
    highlight('beta');
    release();
    press();
    highlight('beta');
    release();

    expect(copied).toEqual(['beta', 'beta']);
  });

  it('does not copy on a click that leaves an earlier highlight as it was', () => {
    press();
    highlight('beta');
    release();
    press();
    release();
    rest();

    expect(copied).toEqual(['beta']);
  });

  it('leaves the clipboard alone when a click drops the highlight', () => {
    press();
    highlight('beta');
    release();
    press();
    release();
    dropHighlight();
    rest();

    expect(copied).toEqual(['beta']);
  });

  it('does not copy what the right button selects', () => {
    press();
    highlight('beta');
    release(2);
    rest();

    expect(copied).toEqual([]);
  });

  it('does not copy what the right button selects when the page hears of it only after the release', () => {
    press();
    document.dispatchEvent(new MouseEvent('pointerup', { button: 2, bubbles: true }));
    highlight('beta');
    rest();

    expect(copied).toEqual([]);
  });

  it('copies a highlight that a touch ends by being cancelled', () => {
    press();
    highlight('beta');
    document.dispatchEvent(new Event('pointercancel', { bubbles: true }));
    rest();

    expect(copied).toEqual(['beta']);
  });

  it('copies a highlight that runs on past the end of the chat', () => {
    press();
    const range = document.createRange();
    range.setStart(document.getElementById('second')!.firstChild!, 0);
    range.setEnd(document.getElementById('outside')!.firstChild!, 4);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    release();

    expect(copied).toHaveLength(1);
  });
});

describe('SelectionCopier without a pointer', () => {
  it('copies once the highlight has stopped growing', () => {
    highlight('alpha');
    vi.advanceTimersByTime(100);
    highlight('alpha beta');
    vi.advanceTimersByTime(100);
    expect(copied).toEqual([]);

    rest();

    expect(copied).toEqual(['alpha beta']);
  });

  it('does not copy again when the page reports the same highlight', () => {
    highlight('alpha');
    rest();
    document.dispatchEvent(new Event('selectionchange'));
    rest();

    expect(copied).toEqual(['alpha']);
  });
});

describe('SelectionCopier leaves alone', () => {
  it('a blank selection', () => {
    press();
    highlight('   ');
    release();

    expect(copied).toEqual([]);
  });

  it('text outside the chat', () => {
    press();
    highlight('elsewhere', 'outside');
    release();

    expect(copied).toEqual([]);
  });

  it('text in an editable element', () => {
    press();
    highlight('draft', 'editor');
    release();

    expect(copied).toEqual([]);
  });

  it('text in a text field', () => {
    const field = document.getElementById('field') as HTMLTextAreaElement;
    press();
    highlight('alpha');
    field.focus();
    field.setSelectionRange(0, 5);
    release();

    expect(copied).toEqual([]);
  });

  it('everything once it is detached', () => {
    detach();
    press();
    highlight('beta');
    release();
    rest();

    expect(copied).toEqual([]);
  });
});

describe('SelectionCopier when the browser refuses its own copy', () => {
  it('writes the text through the clipboard API', () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    execCommand.mockReturnValue(false);

    press();
    highlight('beta');
    release();

    expect(writeText).toHaveBeenCalledWith('beta');
    vi.unstubAllGlobals();
  });
});
