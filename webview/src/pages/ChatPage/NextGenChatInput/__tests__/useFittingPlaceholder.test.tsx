import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useFittingPlaceholder } from '../useFittingPlaceholder';

/**
 * #771: where the composer is too narrow for the whole placeholder, a shorter one without the Enter key's guidance is
 * shown instead of a cut one.
 */

function Probe({ full, short }: { full: string; short: string }) {
  const { placeholder, roomRef, measure } = useFittingPlaceholder(full, short);
  return (
    <div ref={roomRef} data-testid="room">
      <output>{placeholder}</output>
      {measure}
    </div>
  );
}

/** jsdom lays nothing out: the room's width and the full line's width are given here. */
function lay(room: number, line: number) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(room);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(line);
}

const shown = () => screen.getByRole('status').textContent;

describe('useFittingPlaceholder (#771)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['fits with room to spare', 500, 400, 'full text'],
    ['fits exactly', 400, 400, 'full text'],
    ['would be cut by one pixel', 399, 400, 'short'],
  ])('when the whole placeholder %s', (_case, room, line, expected) => {
    lay(room, line);

    render(<Probe full="full text" short="short" />);

    expect(shown()).toBe(expected);
  });

  it('measures again when the text changes', () => {
    lay(300, 400);
    const { rerender } = render(<Probe full="a long placeholder" short="short" />);
    expect(shown()).toBe('short');
    vi.restoreAllMocks();
    lay(300, 200);

    rerender(<Probe full="brief" short="short" />);

    expect(shown()).toBe('brief');
  });
});
