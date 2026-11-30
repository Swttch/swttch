import { memo } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StreamingMessage } from '../StreamingMessage';

const drawn = vi.fn();

// Streamdown skips a drawing when every prop is the one it had, as `memo` does; this stands in for it and counts.
vi.mock('streamdown', async (importOriginal) => ({
  ...(await importOriginal<typeof import('streamdown')>()),
  Streamdown: memo(({ children }: { children: string }) => {
    drawn(children);
    return <div>{children}</div>;
  }),
}));

describe('StreamingMessage (#747)', () => {
  // A page added to the chat draws every reply's wrapper again; the markdown inside must not be parsed again.
  it('does not draw the markdown again when only its wrapper is drawn again', () => {
    const { rerender } = render(<StreamingMessage content="A finished reply." isStreaming={false} plain />);
    expect(drawn).toHaveBeenCalledTimes(1);

    rerender(<StreamingMessage content="A finished reply." isStreaming={false} plain className="" />);
    rerender(<StreamingMessage content="A finished reply." isStreaming={false} plain />);

    expect(drawn).toHaveBeenCalledTimes(1);
  });

  // The library does not look at the word fade, so the drawing is asked for again through what it does look at.
  it('draws it again when the word fade ends, though the text is the same', () => {
    drawn.mockClear();
    const { rerender } = render(<StreamingMessage content="Last words." isStreaming={false} fadeWords plain />);

    rerender(<StreamingMessage content="Last words." isStreaming={false} plain />);

    expect(drawn).toHaveBeenCalledTimes(2);
  });

  it('draws it again when the text changes', () => {
    drawn.mockClear();
    const { rerender } = render(<StreamingMessage content="First." isStreaming={false} plain />);

    rerender(<StreamingMessage content="Second." isStreaming={false} plain />);

    expect(drawn.mock.calls.map(([text]) => text)).toEqual(['First.', 'Second.']);
  });
});
