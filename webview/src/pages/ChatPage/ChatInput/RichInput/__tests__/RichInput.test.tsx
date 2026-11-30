/**
 * Tests for RichInput — a contentEditable="plaintext-only" drop-in replacement
 * for the composer <textarea>.
 *
 * jsdom has no real Selection/Range layout engine, so caret-position assertions
 * are limited. These tests focus on the contract that does work under jsdom:
 *   - value → textContent rendering
 *   - user input (input event) → onChange(textContent)
 *   - external value change → DOM textContent sync (only when differing)
 *   - placeholder / disabled / aria-label attributes
 *   - event delegation (keydown / paste / focus / blur)
 *   - IME guard: composition-in-progress value change must not overwrite DOM
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRef, useState } from 'react';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { RichInput } from '../index';

afterEach(() => cleanup());

/**
 * Simulate a user typing: jsdom doesn't update textContent from key events for
 * contentEditable, so the test writes textContent directly then fires `input`,
 * mirroring how a browser would surface a content mutation.
 */
function typeInto(el: HTMLElement, text: string) {
  el.textContent = text;
  fireEvent.input(el);
}

describe('RichInput — rendering', () => {
  it('renders value as textContent', () => {
    const { getByRole } = render(<RichInput value="hello" onChange={() => {}} />);
    const el = getByRole('textbox');
    expect(el.textContent).toBe('hello');
  });

  it('uses contentEditable=plaintext-only when enabled', () => {
    const { getByRole } = render(<RichInput value="" onChange={() => {}} />);
    const el = getByRole('textbox');
    expect(el.getAttribute('contenteditable')).toBe('plaintext-only');
  });

  it('exposes placeholder via data-placeholder', () => {
    const { getByRole } = render(
      <RichInput value="" onChange={() => {}} placeholder="Type here" />,
    );
    const el = getByRole('textbox');
    expect(el.getAttribute('data-placeholder')).toBe('Type here');
  });

  it('renders aria-label', () => {
    const { getByRole } = render(
      <RichInput value="" onChange={() => {}} ariaLabel="Message input" />,
    );
    expect(getByRole('textbox').getAttribute('aria-label')).toBe('Message input');
  });

  it('sets spellcheck=false', () => {
    const { getByRole } = render(<RichInput value="" onChange={() => {}} />);
    expect(getByRole('textbox').getAttribute('spellcheck')).toBe('false');
  });

  it('disables editing when disabled', () => {
    const { getByRole } = render(
      <RichInput value="x" onChange={() => {}} disabled />,
    );
    const el = getByRole('textbox');
    expect(el.getAttribute('contenteditable')).toBe('false');
  });

  it('applies className', () => {
    const { getByRole } = render(
      <RichInput value="" onChange={() => {}} className="custom-class" />,
    );
    expect(getByRole('textbox').className).toContain('custom-class');
  });

  it('forwards a ref to the editable div', () => {
    const ref = createRef<HTMLDivElement>();
    render(<RichInput ref={ref} value="" onChange={() => {}} />);
    expect(ref.current).toBeInstanceOf(HTMLDivElement);
    expect(ref.current?.getAttribute('role')).toBe('textbox');
  });
});

describe('RichInput — onChange', () => {
  it('calls onChange with textContent on input', () => {
    const onChange = vi.fn();
    const { getByRole } = render(<RichInput value="" onChange={onChange} />);
    const el = getByRole('textbox');
    typeInto(el, 'abc');
    expect(onChange).toHaveBeenCalledWith('abc');
  });

  it('reports empty string when content is cleared', () => {
    const onChange = vi.fn();
    const { getByRole } = render(<RichInput value="x" onChange={onChange} />);
    const el = getByRole('textbox');
    typeInto(el, '');
    expect(onChange).toHaveBeenCalledWith('');
  });
});

describe('RichInput — external value sync', () => {
  it('updates DOM textContent when value prop changes externally', () => {
    const { getByRole, rerender } = render(
      <RichInput value="one" onChange={() => {}} />,
    );
    const el = getByRole('textbox');
    expect(el.textContent).toBe('one');

    rerender(<RichInput value="two" onChange={() => {}} />);
    expect(el.textContent).toBe('two');
  });

  it('does not touch DOM when value already matches textContent', () => {
    const { getByRole, rerender } = render(
      <RichInput value="same" onChange={() => {}} />,
    );
    const el = getByRole('textbox');
    // Simulate user already having this exact text in the node.
    const setterSpy = vi.spyOn(el, 'textContent', 'set');
    rerender(<RichInput value="same" onChange={() => {}} />);
    expect(setterSpy).not.toHaveBeenCalled();
    setterSpy.mockRestore();
  });

  it('clears textContent when value becomes empty', () => {
    const { getByRole, rerender } = render(
      <RichInput value="text" onChange={() => {}} />,
    );
    const el = getByRole('textbox');
    rerender(<RichInput value="" onChange={() => {}} />);
    expect(el.textContent).toBe('');
  });
});

describe('RichInput — event delegation', () => {
  it('delegates onKeyDown', () => {
    const onKeyDown = vi.fn();
    const { getByRole } = render(
      <RichInput value="" onChange={() => {}} onKeyDown={onKeyDown} />,
    );
    fireEvent.keyDown(getByRole('textbox'), { key: 'Enter' });
    expect(onKeyDown).toHaveBeenCalled();
  });

  it('delegates onPaste', () => {
    const onPaste = vi.fn();
    const { getByRole } = render(
      <RichInput value="" onChange={() => {}} onPaste={onPaste} />,
    );
    fireEvent.paste(getByRole('textbox'));
    expect(onPaste).toHaveBeenCalled();
  });

  it('delegates onFocus', () => {
    const onFocus = vi.fn();
    const { getByRole } = render(
      <RichInput value="" onChange={() => {}} onFocus={onFocus} />,
    );
    fireEvent.focus(getByRole('textbox'));
    expect(onFocus).toHaveBeenCalled();
  });

  it('delegates onBlur', () => {
    const onBlur = vi.fn();
    const { getByRole } = render(
      <RichInput value="" onChange={() => {}} onBlur={onBlur} />,
    );
    fireEvent.blur(getByRole('textbox'));
    expect(onBlur).toHaveBeenCalled();
  });
});

describe('RichInput — mirror overlay / chips', () => {
  it('renders an aria-hidden mirror overlay alongside the editable div', () => {
    const { container } = render(<RichInput value="hello" onChange={() => {}} />);
    const mirror = container.querySelector('.richInputMirror');
    expect(mirror).not.toBeNull();
    expect(mirror?.getAttribute('aria-hidden')).toBe('true');
  });

  it('renders no chips when highlightTokens is empty', () => {
    const { container } = render(
      <RichInput value="src/file.ts hello" onChange={() => {}} />,
    );
    expect(container.querySelectorAll('.richInputChip').length).toBe(0);
  });

  it('wraps a known token in a chip span inside the mirror', () => {
    const { container } = render(
      <RichInput
        value="see src/file.ts#L10-L25 now"
        onChange={() => {}}
        highlightTokens={['src/file.ts#L10-L25']}
      />,
    );
    const chips = container.querySelectorAll('.richInputChip');
    expect(chips.length).toBe(1);
    expect(chips[0].textContent).toBe('src/file.ts#L10-L25');
  });

  it('does not chip arbitrary text that is not a known token', () => {
    const { container } = render(
      <RichInput value="this is src/other.ts" onChange={() => {}} highlightTokens={['src/file.ts']} />,
    );
    expect(container.querySelectorAll('.richInputChip').length).toBe(0);
  });

  it('renders a chip for every occurrence of a repeated token', () => {
    const { container } = render(
      <RichInput value="a.ts and a.ts" onChange={() => {}} highlightTokens={['a.ts']} />,
    );
    expect(container.querySelectorAll('.richInputChip').length).toBe(2);
  });

  it('keeps the editable textbox reachable (mirror is aria-hidden)', () => {
    const { getByRole } = render(
      <RichInput value="src/file.ts" onChange={() => {}} highlightTokens={['src/file.ts']} />,
    );
    // getByRole ignores aria-hidden mirror — the textbox is the editable div.
    expect(getByRole('textbox').textContent).toBe('src/file.ts');
  });
});

describe('RichInput — IME composition guard', () => {
  it('does not overwrite DOM textContent while composition is active', () => {
    const { getByRole, rerender } = render(
      <RichInput value="" onChange={() => {}} />,
    );
    const el = getByRole('textbox');

    // User begins IME composition; the live DOM holds the in-progress text.
    fireEvent.compositionStart(el);
    el.textContent = '한';

    // A value prop update arrives mid-composition (e.g. stale parent state).
    rerender(<RichInput value="" onChange={() => {}} />);

    // The composing text must survive — sync is skipped during composition.
    expect(el.textContent).toBe('한');
  });

  it('calls onChange with final text on compositionend', () => {
    const onChange = vi.fn();
    const { getByRole } = render(<RichInput value="" onChange={onChange} />);
    const el = getByRole('textbox');

    fireEvent.compositionStart(el);
    el.textContent = '한글';
    fireEvent.compositionEnd(el);

    expect(onChange).toHaveBeenLastCalledWith('한글');
  });

  it('does not call onChange mid-composition (only on compositionend)', () => {
    const onChange = vi.fn();
    const { getByRole } = render(<RichInput value="" onChange={onChange} />);
    const el = getByRole('textbox');

    fireEvent.compositionStart(el);
    // In-progress glyph: input fires but onChange must stay silent. The event
    // carries the shape a real browser emits mid-composition (measured on
    // Windows 11 + JCEF): insertCompositionText with isComposing true.
    el.textContent = 'ㅎ';
    fireEvent.input(el, { inputType: 'insertCompositionText', isComposing: true });
    fireEvent.compositionUpdate(el);
    expect(onChange).not.toHaveBeenCalled();

    el.textContent = '한';
    fireEvent.compositionEnd(el);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('한');
  });

  it('tells the text being composed apart from the value, mid-composition (#735)', () => {
    const onChange = vi.fn();
    const onLiveText = vi.fn();
    const { getByRole } = render(<RichInput value="" onChange={onChange} onLiveText={onLiveText} />);
    const el = getByRole('textbox');

    fireEvent.compositionStart(el);
    el.textContent = 'ㅇ';
    fireEvent.input(el, { inputType: 'insertCompositionText', isComposing: true });

    expect(onLiveText).toHaveBeenLastCalledWith('ㅇ');
    expect(onChange).not.toHaveBeenCalled();
  });

  const underlined = (container: HTMLElement) => container.querySelector('[data-testid="richInputComposing"]')?.textContent ?? null;

  /** Compose `data` at offset `at` of the box, as a browser tells it. */
  const compose = (el: HTMLElement, before: string, at: number, data: string) => {
    el.textContent = before;
    window.getSelection()!.collapse(el.firstChild ?? el, at);
    fireEvent.compositionStart(el);
    el.textContent = before.slice(0, at) + data + before.slice(at);
    fireEvent.compositionUpdate(el, { data });
    fireEvent.input(el, { inputType: 'insertCompositionText', isComposing: true });
  };

  /** A box whose value follows what is typed, as the composer's does. */
  function Followed({ initial }: { initial: string }) {
    const [value, setValue] = useState(initial);
    return <RichInput value={value} onChange={setValue} />;
  }

  it('underlines the characters being composed, wherever they are, and no longer once they are in', () => {
    const { getByRole, container } = render(<Followed initial="ab cd" />);
    const el = getByRole('textbox');

    compose(el, 'ab cd', 3, 'にほん');
    expect(underlined(container)).toBe('にほん');

    fireEvent.compositionEnd(el);
    expect(underlined(container)).toBeNull();
  });

  it('ends the underline of a composition left without a compositionend (#403)', () => {
    const { getByRole, container } = render(<Followed initial="" />);
    const el = getByRole('textbox');
    compose(el, '', 0, '한');

    el.textContent = '한a';
    fireEvent.input(el, { inputType: 'insertText', isComposing: false });

    expect(underlined(container)).toBeNull();
  });

  /**
   * Issue #403. On Windows 11 the Hangul IME abandons its last composition
   * without firing compositionend: Backspace erases the in-progress syllable
   * and the HangulMode key switches layout, but no trailing composition event
   * arrives. Before the fix the composing flag stayed up forever, so every
   * later keystroke reached the mirror but never the parent — the composer
   * showed "/clear" while still holding the text from before the composition,
   * which is why the slash palette never filtered and the send button
   * submitted the stale text.
   */
  it('keeps reporting typed text after an IME abandons a composition without compositionend (#403)', () => {
    const onChange = vi.fn();
    const { getByRole } = render(<RichInput value="" onChange={onChange} />);
    const el = getByRole('textbox');

    // A composition starts and never ends.
    fireEvent.compositionStart(el);
    el.textContent = '/ㄱ';
    fireEvent.input(el, { inputType: 'insertCompositionText', isComposing: true });
    expect(onChange).not.toHaveBeenCalled();

    // Backspace erases the composing syllable — no compositionend fires.
    el.textContent = '/';
    fireEvent.input(el, { inputType: 'deleteContentBackward', isComposing: false });
    expect(onChange).toHaveBeenLastCalledWith('/');

    // Typing in the English layout must keep reaching the parent.
    el.textContent = '/c';
    fireEvent.input(el, { inputType: 'insertText', isComposing: false });
    expect(onChange).toHaveBeenLastCalledWith('/c');

    el.textContent = '/clear';
    fireEvent.input(el, { inputType: 'insertText', isComposing: false });
    expect(onChange).toHaveBeenLastCalledWith('/clear');
  });
});

describe('RichInput — mirror real-time display (IME)', () => {
  it('paints the mirror with in-progress composition text immediately', () => {
    const { getByRole, container } = render(
      <RichInput value="" onChange={() => {}} />,
    );
    const el = getByRole('textbox');
    const mirror = container.querySelector('.richInputMirror');

    fireEvent.compositionStart(el);
    // Composition update carries the in-progress glyph; the mirror must paint
    // it at once even though the controlled `value` is still "".
    el.textContent = '한';
    fireEvent.compositionUpdate(el);

    expect(mirror?.textContent).toBe('한');
  });

  it('paints the mirror via input event during composition', () => {
    const { getByRole, container } = render(
      <RichInput value="" onChange={() => {}} />,
    );
    const el = getByRole('textbox');
    const mirror = container.querySelector('.richInputMirror');

    fireEvent.compositionStart(el);
    el.textContent = '가';
    // Mid-composition inputs carry insertCompositionText / isComposing true
    // (measured on Windows 11 + JCEF); without that shape the editor would
    // rightly treat this edit as living outside the composition.
    fireEvent.input(el, { inputType: 'insertCompositionText', isComposing: true });

    expect(mirror?.textContent).toBe('가');
  });

  it('mirror reflects the final text after compositionend', () => {
    const { getByRole, container } = render(
      <RichInput value="" onChange={() => {}} />,
    );
    const el = getByRole('textbox');
    const mirror = container.querySelector('.richInputMirror');

    fireEvent.compositionStart(el);
    el.textContent = '한글';
    fireEvent.compositionUpdate(el);
    fireEvent.compositionEnd(el);

    expect(mirror?.textContent).toBe('한글');
  });
});

describe('RichInput — mirror tracks display text', () => {
  it('paints the mirror with controlled user input', () => {
    // A normal controlled parent echoes the typed value straight back.
    const onChange = vi.fn();
    const { getByRole, container, rerender } = render(
      <RichInput value="" onChange={onChange} />,
    );
    const el = getByRole('textbox');
    const mirror = container.querySelector('.richInputMirror');

    el.textContent = 'abc';
    fireEvent.input(el);
    expect(onChange).toHaveBeenCalledWith('abc');

    rerender(<RichInput value="abc" onChange={onChange} />);
    expect(mirror?.textContent).toBe('abc');
  });

  it('repaints the mirror when value changes externally', () => {
    const { container, rerender } = render(
      <RichInput value="one" onChange={() => {}} />,
    );
    const mirror = container.querySelector('.richInputMirror');
    expect(mirror?.textContent).toBe('one');

    rerender(<RichInput value="two" onChange={() => {}} />);
    expect(mirror?.textContent).toBe('two');
  });

  it('clears the mirror when value is reset to empty (submit/clear)', () => {
    const { container, rerender } = render(
      <RichInput value="typed" onChange={() => {}} />,
    );
    const mirror = container.querySelector('.richInputMirror');
    expect(mirror?.textContent).toBe('typed');

    rerender(<RichInput value="" onChange={() => {}} />);
    expect(mirror?.textContent).toBe('');
  });
});

describe('RichInput — placeholder', () => {
  it('keeps data-placeholder on the editable div for empty value', () => {
    const { getByRole } = render(
      <RichInput value="" onChange={() => {}} placeholder="Ask anything" />,
    );
    const el = getByRole('textbox');
    expect(el.getAttribute('data-placeholder')).toBe('Ask anything');
  });

  it('leaves the editable div truly empty for an empty value', () => {
    const { getByRole } = render(
      <RichInput value="" onChange={() => {}} placeholder="Ask anything" />,
    );
    const el = getByRole('textbox');
    // A real `:empty` node (no stray text/<br>) is required for the CSS
    // placeholder `:empty:before` to render.
    expect(el.textContent).toBe('');
    expect(el.childNodes.length).toBe(0);
  });
});

/**
 * Issue #329 — the two layers must wrap identically.
 *
 * Only the editable layer scrolls, so on platforms that draw a classic,
 * space-taking scrollbar (Windows/Linux JCEF & Chromium) its content box would
 * narrow once the text overflows, while the clipped mirror stays full width.
 * The layers then wrap at different points and the same glyph lands a line
 * apart — invisible until ::selection paints the transparent editable glyphs.
 *
 * jsdom has no layout engine, so the wrap itself cannot be measured here. The
 * markup half of the contract is assertable: both layers carry the same
 * width-affecting layout classes. The stylesheet half (the scrollbar gutter)
 * is guarded in theme/__tests__/richInputGutter.css.test.ts.
 */
describe('RichInput — mirror/editable wrap parity (issue #329)', () => {
  /** Classes that change how wide the content box is, and thus where text wraps. */
  const WIDTH_AFFECTING = [
    'w-full',
    'ps-3',
    'pe-11',
    'text-base',
    'leading-normal',
    'whitespace-pre-wrap',
    'break-words',
  ];

  it('gives both layers the same width-affecting layout classes', () => {
    const { container, getByRole } = render(<RichInput value="hello" onChange={() => {}} />);
    const editable = getByRole('textbox');
    const mirror = container.querySelector('.richInputMirror');

    for (const cls of WIDTH_AFFECTING) {
      expect(editable.classList.contains(cls), `editable is missing ${cls}`).toBe(true);
      expect(mirror?.classList.contains(cls), `mirror is missing ${cls}`).toBe(true);
    }
  });
});

describe('RichInput — ghost text', () => {
  it('paints the suggestion in the mirror after the text', () => {
    const { container } = render(<RichInput value="/rename " ghostText="My session" onChange={() => {}} />);
    const mirror = container.querySelector('.richInputMirror');

    expect(mirror?.textContent).toBe('/rename My session');
    expect(mirror?.querySelector('[data-testid=richInputGhost]')?.textContent).toBe('My session');
  });

  it('keeps the suggestion out of the value the user would send', () => {
    const { getByRole } = render(<RichInput value="/rename " ghostText="My session" onChange={() => {}} />);

    expect(getByRole('textbox').textContent).toBe('/rename ');
  });

  it('paints the hint after the suggestion, as a separate element', () => {
    const { container } = render(
      <RichInput value="/rename " ghostText="My session" ghostHint="(Tab to accept)" onChange={() => {}} />,
    );
    const mirror = container.querySelector('.richInputMirror');

    expect(mirror?.querySelector('[data-testid=richInputGhostHint]')?.textContent).toBe('(Tab to accept)');
    expect(mirror?.querySelector('[data-testid=richInputGhost]')?.textContent).toBe('My session');
  });

  it('paints no hint when there is no suggestion to accept', () => {
    const { container } = render(
      <RichInput value="/rename " ghostHint="(Tab to accept)" onChange={() => {}} />,
    );

    expect(container.querySelector('[data-testid=richInputGhostHint]')).toBeNull();
  });

  it('paints nothing extra without a suggestion', () => {
    const { container } = render(<RichInput value="/rename " onChange={() => {}} />);

    expect(container.querySelector('[data-testid=richInputGhost]')).toBeNull();
  });
});

describe('RichInput — a suggestion on an empty box', () => {
  it('stands where the placeholder would, instead of on top of it', () => {
    const { getByRole } = render(
      <RichInput value="" placeholder="Ask anything" ghostText="run the tests" onChange={() => {}} />,
    );

    expect(getByRole('textbox')).toHaveAttribute('data-placeholder', '');
  });

  // A long suggestion goes on to the next line as typed text does, so the box has to grow
  // with it: the painted layer stops floating over the editable one and shares its cell.
  it.each(['', '/rename '])('lets a long suggestion wrap and makes the box that tall (value %j)', (value) => {
    const { container, getByRole, getByTestId, rerender } = render(
      <RichInput value={value} ghostText="run the tests" onChange={() => {}} />,
    );
    const mirror = container.querySelector('.richInputMirror')!;
    const box = getByRole('textbox');

    expect(getByTestId('richInputGhost').className).not.toContain('truncate');
    expect(box.parentElement).toHaveClass('grid');
    expect(mirror).not.toHaveClass('absolute');
    expect(mirror).toHaveClass('col-start-1', 'row-start-1');
    expect(box).toHaveClass('col-start-1', 'row-start-1');

    rerender(<RichInput value={value} onChange={() => {}} />);
    expect(mirror).toHaveClass('absolute');
    expect(box.parentElement).not.toHaveClass('grid');
  });
});
