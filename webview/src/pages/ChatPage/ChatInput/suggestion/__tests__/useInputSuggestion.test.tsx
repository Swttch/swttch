import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { InputSuggestionSource, suggestionGap } from '../inputSuggestion';
import { useInputSuggestion } from '../useInputSuggestion';

const SOURCE = InputSuggestionSource.NextPrompt;

function mount(initial: { value: string; suspended?: boolean; caretAtEnd?: () => boolean }) {
  const write = vi.fn();
  const view = renderHook(
    (props: { value: string; suspended?: boolean }) =>
      useInputSuggestion({ ...props, write, caretAtEnd: initial.caretAtEnd ?? (() => true) }),
    { initialProps: initial },
  );
  return { ...view, write };
}

function press(key: string, over: Partial<Record<'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey' | 'composing', boolean>> = {}) {
  return {
    key,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    nativeEvent: { isComposing: over.composing === true },
    preventDefault: vi.fn(),
    ...over,
  };
}

describe('suggestionGap', () => {
  it.each([
    ['', ''],
    ['good', ' '],
    ['good ', ''],
    ['first line\n', ''],
    ['/rename ', ''],
  ])('puts %j before a suggestion as %j', (value, gap) => {
    expect(suggestionGap(value)).toBe(gap);
  });
});

describe('input suggestion', () => {
  it('shows a suggestion after the value, one space apart', () => {
    const { result } = mount({ value: 'good' });

    act(() => result.current.show({ source: SOURCE, text: 'run the tests' }));

    expect(result.current.ghost).toBe(' run the tests');
  });

  it('hides while the value differs and comes back when the value returns', () => {
    const view = mount({ value: '' });
    act(() => view.result.current.show({ source: SOURCE, text: 'run the tests' }));

    view.rerender({ value: 'n' });
    expect(view.result.current.ghost).toBeNull();

    view.rerender({ value: '' });
    expect(view.result.current.ghost).toBe('run the tests');
  });

  it('replaces the earlier suggestion with the later one', () => {
    const { result } = mount({ value: '' });

    act(() => result.current.show({ source: SOURCE, text: 'first' }));
    act(() => result.current.show({ source: InputSuggestionSource.Rename, text: 'second' }));

    expect(result.current.ghost).toBe('second');
  });

  it('is only taken away by the one that put it there', () => {
    const { result } = mount({ value: '' });
    act(() => result.current.show({ source: SOURCE, text: 'run the tests' }));

    act(() => result.current.clear(InputSuggestionSource.Rename));
    expect(result.current.ghost).toBe('run the tests');

    act(() => result.current.clear(SOURCE));
    expect(result.current.ghost).toBeNull();
  });

  it('writes the suggestion as ordinary text when accepted, and forgets it', () => {
    const { result, write } = mount({ value: 'good' });
    act(() => result.current.show({ source: SOURCE, text: 'run the tests' }));

    act(() => { result.current.accept(); });

    expect(write).toHaveBeenCalledWith(' run the tests');
    expect(result.current.ghost).toBeNull();
  });

  it.each(['Tab', 'ArrowRight'])('takes %s as acceptance', (key) => {
    const { result, write } = mount({ value: '' });
    act(() => result.current.show({ source: SOURCE, text: 'run the tests' }));
    const event = press(key);

    let taken = false;
    act(() => { taken = result.current.handleKeyDown(event as never); });

    expect(taken).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(write).toHaveBeenCalledWith('run the tests');
  });

  it('takes the left arrow instead where the text runs right to left', () => {
    document.documentElement.dir = 'rtl';
    try {
      const { result } = mount({ value: '' });
      act(() => result.current.show({ source: SOURCE, text: 'x' }));

      let right = true;
      act(() => { right = result.current.handleKeyDown(press('ArrowRight') as never); });
      expect(right).toBe(false);

      let left = false;
      act(() => { left = result.current.handleKeyDown(press('ArrowLeft') as never); });
      expect(left).toBe(true);
    } finally {
      document.documentElement.dir = '';
    }
  });

  it.each([
    ['Enter', press('Enter')],
    ['Shift+Tab', press('Tab', { shiftKey: true })],
    ['Ctrl+ArrowRight', press('ArrowRight', { ctrlKey: true })],
    ['Tab while an input method composes', press('Tab', { composing: true })],
  ])('leaves %s to the input box', (_name, event) => {
    const { result, write } = mount({ value: '' });
    act(() => result.current.show({ source: SOURCE, text: 'x' }));

    let taken = true;
    act(() => { taken = result.current.handleKeyDown(event as never); });

    expect(taken).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it('leaves the keys alone while the caret is not at the end', () => {
    const { result } = mount({ value: 'good', caretAtEnd: () => false });
    act(() => result.current.show({ source: SOURCE, text: 'x' }));

    let taken = true;
    act(() => { taken = result.current.handleKeyDown(press('Tab') as never); });

    expect(taken).toBe(false);
  });

  it('shows and takes nothing while suspended', () => {
    const view = mount({ value: '', suspended: true });
    act(() => view.result.current.show({ source: SOURCE, text: 'x' }));

    expect(view.result.current.ghost).toBeNull();
    let taken = true;
    act(() => { taken = view.result.current.handleKeyDown(press('Tab') as never); });
    expect(taken).toBe(false);

    view.rerender({ value: '', suspended: false });
    expect(view.result.current.ghost).toBe('x');
  });
});
