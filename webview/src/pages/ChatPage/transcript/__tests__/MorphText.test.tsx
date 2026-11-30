import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import { MorphText } from '../MorphText';

describe('MorphText', () => {
  it('draws the first sentence without any animation', () => {
    const { container } = render(<MorphText id="a">Running a command</MorphText>);

    expect(container.querySelector('.morph-in')).toBeNull();
    expect(container.querySelector('.morph-out')).toBeNull();
    expect(container.textContent).toBe('Running a command');
  });

  it('keeps the old sentence over the new one until its fade ends, then takes it away', () => {
    const { container, rerender } = render(<MorphText id="a">Running a command</MorphText>);
    rerender(<MorphText id="b">Read 3 files</MorphText>);

    const leaving = container.querySelector('.morph-out');
    expect(leaving?.textContent).toBe('Running a command');
    expect(container.querySelector('.morph-in')?.textContent).toBe('Read 3 files');

    fireEvent.animationEnd(leaving as Element);
    expect(container.querySelector('.morph-out')).toBeNull();
    expect(container.textContent).toBe('Read 3 files');
  });

  it('does not treat a change of the children under the same id as a new sentence', () => {
    const { container, rerender } = render(<MorphText id="a">Ran 1 command</MorphText>);
    rerender(<MorphText id="a">Ran 2 commands</MorphText>);

    expect(container.querySelector('.morph-out')).toBeNull();
    expect(container.querySelector('.morph-in')).toBeNull();
    expect(container.textContent).toBe('Ran 2 commands');
  });
});

// The box takes a longer sentence's width over a moment (a CSS transition), so what it measures as the sentence
// changes is the old, narrower box. jsdom lays nothing out: the widths and the observer are given here.
describe('the fade at the end of a line that is cut', () => {
  const observers: Array<{ notify: () => void; watched: Element[] }> = [];
  let room = 0;

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    observers.length = 0;
  });

  function layOut() {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private entry: (typeof observers)[number];
        constructor(callback: () => void) {
          this.entry = { notify: callback, watched: [] };
          observers.push(this.entry);
        }
        observe(element: Element) { this.entry.watched.push(element); }
        disconnect() { this.entry.watched.length = 0; }
      },
    );
    // A sentence is ten pixels a letter; the box has whatever room it has right now.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      const layer = this.classList.contains('morph-text') ? this.querySelector('.morph-layer:not(.morph-out)') : this;
      return (layer?.textContent?.length ?? 0) * 10;
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => room);
  }

  /** The box changed size, as it does through a transition and at its end. */
  const resizeTo = (width: number, box: Element) => {
    room = width;
    act(() => observers.filter((o) => o.watched.includes(box)).forEach((o) => o.notify()));
  };

  it('is gone once the box has grown to a longer sentence', () => {
    layOut();
    room = 40;
    const { container, rerender } = render(<MorphText id="a">Sent</MorphText>);
    rerender(<MorphText id="b">Sent to the agent</MorphText>);
    const box = container.querySelector('.morph-text') as Element;

    resizeTo(170, box);

    expect(box.classList.contains('morph-fade-end')).toBe(false);
  });

  it('is there while the line has less room than the sentence, and follows the room', () => {
    layOut();
    room = 170;
    const { container } = render(<MorphText id="a">Sent to the agent</MorphText>);
    const box = container.querySelector('.morph-text') as Element;
    expect(box.classList.contains('morph-fade-end')).toBe(false);

    resizeTo(100, box);
    expect(box.classList.contains('morph-fade-end')).toBe(true);

    resizeTo(170, box);
    expect(box.classList.contains('morph-fade-end')).toBe(false);
  });
});
