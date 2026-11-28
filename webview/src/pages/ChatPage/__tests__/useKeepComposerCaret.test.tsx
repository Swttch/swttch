import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { ChatInputFocusProvider, useChatInputFocus } from '@/contexts/ChatInputFocusContext';
import { getSelectionRange, setSelectionRange } from '@/utils/domSelection';
import { ReadBeforeCommit } from '../ReadBeforeCommit';
import { useKeepComposerCaret } from '../useKeepComposerCaret';

const TEXT = 'draft in the box';

// Two composers that differ only in their identity, as the classic and the next-gen one do to React: swapping one
// for the other mounts a new editor.
function makeComposer(name: string) {
  return function Composer() {
    const { textareaRef } = useChatInputFocus();
    return (
      <div data-testid={name} ref={textareaRef} contentEditable suppressContentEditableWarning tabIndex={0}>
        {TEXT}
      </div>
    );
  };
}
const First = makeComposer('first');
const Second = makeComposer('second');

function Page() {
  const [swapped, setSwapped] = useState(false);
  const Composer = swapped ? Second : First;
  const read = useKeepComposerCaret(Composer);
  return (
    <>
      <ReadBeforeCommit when={swapped ? 'second' : 'first'} read={read} />
      <button type="button" onClick={() => setSwapped(true)}>swap</button>
      <Composer />
    </>
  );
}

function renderPage() {
  render(
    <ChatInputFocusProvider>
      <Page />
    </ChatInputFocusProvider>,
  );
}

describe('useKeepComposerCaret', () => {
  it.each([
    ['the caret', 7, 7],
    ['the selected text', 2, 9],
  ])('keeps %s where it was in the new editor', (_name, start, end) => {
    renderPage();
    const before = screen.getByTestId('first');
    before.focus();
    setSelectionRange(before, start, end);

    fireEvent.click(screen.getByText('swap'));

    const after = screen.getByTestId('second');
    expect(document.activeElement).toBe(after);
    expect(getSelectionRange(after)).toEqual({ start, end });
  });

  it('leaves the new editor alone when the old one did not have the focus', () => {
    renderPage();
    screen.getByText('swap').focus();

    fireEvent.click(screen.getByText('swap'));

    expect(document.activeElement).not.toBe(screen.getByTestId('second'));
  });
});
