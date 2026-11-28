import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { useComposerInUse } from '../useComposerInUse';

/**
 * #771: on a phone, a narrow composer stands in two rows while it is being used: from the moment its editor is pressed
 * until the person leaves it. Pressing one of its own buttons or menus is not leaving it, or the row would fold under
 * the finger. On a computer no keyboard comes up, so being focused changes nothing there: only what is typed does.
 */

function Probe() {
  const { inUse, handlers } = useComposerInUse();
  return (
    <>
      <div {...handlers} data-testid="composer" data-in-use={inUse}>
        <input aria-label="editor" />
        <button type="button">add</button>
        {/* A menu opened from the composer is drawn on the body. */}
        {createPortal(<button type="button">menu row</button>, document.body)}
      </div>
      <button type="button">elsewhere</button>
    </>
  );
}

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)';
const COMPUTER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';

const device = (userAgent: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
const inUse = () => screen.getByTestId('composer').getAttribute('data-in-use') === 'true';
const editor = () => screen.getByLabelText('editor') as HTMLInputElement;
const button = (name: string) => screen.getByRole('button', { name });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const focus = () => act(() => { editor().focus(); });
const blur = () => act(() => { editor().blur(); });

/** A tap on the editor: the press, the focus it brings, the click. */
function tapEditor() {
  act(() => { fireEvent.pointerDown(editor()); });
  focus();
  act(() => { fireEvent.pointerUp(editor()); });
  act(() => { fireEvent.click(editor()); });
}

/** A tap as iOS Safari delivers it on a button: the editor loses the focus and nothing takes it. */
function tapLosingFocus(target: Element) {
  act(() => { fireEvent.pointerDown(target); });
  blur();
  act(() => { fireEvent.pointerUp(target); });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useComposerInUse on a computer (#771)', () => {
  beforeEach(() => device(COMPUTER));

  it('is never in use for the focus or a click: no keyboard comes up', () => {
    render(<Probe />);

    tapEditor();
    wait(2000);

    expect(inUse()).toBe(false);
  });
});

describe('useComposerInUse on a phone (#771)', () => {
  beforeEach(() => device(PHONE));

  it('is in use from the moment the editor is tapped', () => {
    render(<Probe />);
    expect(inUse()).toBe(false);

    tapEditor();

    expect(inUse()).toBe(true);
  });

  it('is not in use for a focus the app gave it, until the editor is tapped', () => {
    render(<Probe />);

    focus();

    expect(inUse()).toBe(false);

    // The editor already has the focus, so the tap brings no new focus: the tap itself begins the use.
    act(() => { fireEvent.click(editor()); });

    expect(inUse()).toBe(true);
  });

  it('is not begun by a press on one of its buttons, even one that gives the button the focus', () => {
    render(<Probe />);

    act(() => { fireEvent.pointerDown(button('add')); });
    act(() => { button('add').focus(); });
    act(() => { fireEvent.pointerUp(button('add')); });
    act(() => { fireEvent.click(button('add')); });
    wait(2000);

    expect(inUse()).toBe(false);
  });

  it('is left when the focus goes with no press at all, as the keyboard being put away does', () => {
    render(<Probe />);
    tapEditor();
    wait(2000);

    blur();
    wait(0);

    expect(inUse()).toBe(false);
  });

  it('is left by a press elsewhere', () => {
    render(<Probe />);
    tapEditor();
    wait(2000);

    tapLosingFocus(button('elsewhere'));
    wait(0);

    expect(inUse()).toBe(false);
  });

  it.each(['add', 'menu row'])('stays in use through a press on "%s" that drops the focus', (name) => {
    render(<Probe />);
    tapEditor();

    tapLosingFocus(button(name));
    wait(2000);

    expect(inUse()).toBe(true);
  });

  it('is left by a press elsewhere after that, the editor not having the focus any more', () => {
    render(<Probe />);
    tapEditor();
    tapLosingFocus(button('add'));
    wait(2000);

    act(() => { fireEvent.pointerDown(button('elsewhere')); });

    expect(inUse()).toBe(false);
  });

  it('stays in use while the editor keeps the focus, whatever is pressed', () => {
    render(<Probe />);
    tapEditor();

    act(() => { fireEvent.pointerDown(button('elsewhere')); });
    act(() => { fireEvent.pointerUp(button('elsewhere')); });
    wait(2000);

    expect(inUse()).toBe(true);
  });

  it('stays in use as the focus moves into one of its menus', () => {
    render(<Probe />);
    tapEditor();
    wait(2000);

    act(() => { button('menu row').focus(); });
    wait(2000);

    expect(inUse()).toBe(true);
  });
});
