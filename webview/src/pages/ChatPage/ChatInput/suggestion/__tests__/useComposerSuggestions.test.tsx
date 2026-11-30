import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useComposerSuggestions } from '../useComposerSuggestions';

interface Props {
  value: string;
  sessionTitle?: string;
  nextPrompt?: string | null;
}

function mount(initial: Props) {
  return renderHook(
    (props: Props) =>
      useComposerSuggestions({
        sessionTitle: undefined,
        nextPrompt: null,
        ...props,
        suspended: false,
        write: vi.fn(),
        caretAtEnd: () => true,
      }),
    { initialProps: initial },
  );
}

describe('what the composer suggests', () => {
  it('shows the next prompt in an empty box', () => {
    const { result } = mount({ value: '', nextPrompt: 'run the tests' });

    expect(result.current.ghost).toBe('run the tests');
  });

  it('keeps a next prompt that arrived while the user typed until the box is empty', () => {
    const view = mount({ value: 'wait', nextPrompt: 'run the tests' });
    expect(view.result.current.ghost).toBeNull();

    view.rerender({ value: '', nextPrompt: 'run the tests' });
    expect(view.result.current.ghost).toBe('run the tests');
  });

  it('takes the next prompt away once there is none', () => {
    const view = mount({ value: '', nextPrompt: 'run the tests' });

    view.rerender({ value: '', nextPrompt: null });

    expect(view.result.current.ghost).toBeNull();
  });

  it('offers the title after /rename, and the next prompt again after the box empties', () => {
    const view = mount({ value: '', nextPrompt: 'run the tests', sessionTitle: 'Old title' });

    view.rerender({ value: '/rename ', nextPrompt: 'run the tests', sessionTitle: 'Old title' });
    expect(view.result.current.ghost).toBe('Old title');

    view.rerender({ value: '/rename N', nextPrompt: 'run the tests', sessionTitle: 'Old title' });
    expect(view.result.current.ghost).toBeNull();

    view.rerender({ value: '', nextPrompt: 'run the tests', sessionTitle: 'Old title' });
    expect(view.result.current.ghost).toBe('run the tests');
  });
});
