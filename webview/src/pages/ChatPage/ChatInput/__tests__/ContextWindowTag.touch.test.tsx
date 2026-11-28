import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContextWindowTag } from '../ContextWindowTag';

/**
 * #771: on a phone, or under a finger, pressing the ring is the only way to learn what it is. Compacting cannot be
 * undone, so such a press opens the box and compacts nothing; a button inside the box does. A mouse still compacts at
 * once.
 */

let usage = { totalTokens: 500_000, contextWindow: 1_000_000, maxOutputTokens: 0 };

vi.mock('@/contexts/ChatStreamContext', () => ({
  useChatStreamContext: () => ({ contextWindowUsage: usage }),
}));
vi.mock('@/contexts/SettingsContext', () => ({
  useSettings: () => ({ settings: {}, updateSetting: vi.fn() }),
}));
vi.mock('@/hooks/useContextWindowProbe', () => ({ useContextWindowProbe: () => undefined }));

const badge = () => screen.getByRole('button', { name: '50%' });
const compactButton = () => screen.queryByRole<HTMLButtonElement>('button', { name: 'Compact now' });

const tap = (user: ReturnType<typeof userEvent.setup>, target: Element) =>
  user.pointer({ keys: '[TouchA]', target });

describe('ContextWindowTag where a press only opens the box (#771)', () => {
  beforeEach(() => {
    usage = { totalTokens: 500_000, contextWindow: 1_000_000, maxOutputTokens: 0 };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not compact on a phone, however the press arrives', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14)');
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<ContextWindowTag onClick={onClick} />);

    await user.click(badge());

    await waitFor(() => expect(compactButton()).toBeTruthy());
    expect(onClick).not.toHaveBeenCalled();

    await user.click(compactButton()!);

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('shows the button greyed out under 10% used, where compacting is not offered', async () => {
    usage = { totalTokens: 73_000, contextWindow: 1_000_000, maxOutputTokens: 0 };
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<ContextWindowTag onClick={onClick} />);

    await tap(user, screen.getByRole('button', { name: '7%' }).parentElement!);

    await waitFor(() => expect(compactButton()?.disabled).toBe(true));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('opens the box without compacting, and compacts from the button in it', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<ContextWindowTag onClick={onClick} />);

    await tap(user, badge());

    await waitFor(() => expect(compactButton()).toBeTruthy());
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.queryByText('Click to compact now.')).toBeNull();

    await tap(user, compactButton()!);

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('compacts at once under a mouse, and offers no second button', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<ContextWindowTag onClick={onClick} />);

    await user.hover(badge());
    await waitFor(() => expect(screen.getByText('Click to compact now.')).toBeTruthy());
    expect(compactButton()).toBeNull();

    await user.click(badge());

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('compacts at once from the keyboard after a finger was used', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<ContextWindowTag onClick={onClick} />);
    await tap(user, badge());

    badge().focus();
    await user.keyboard('{Enter}');

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('closes the box on a press anywhere else, and not on a press inside it', async () => {
    const user = userEvent.setup();
    render(<ContextWindowTag onClick={vi.fn()} />);
    await tap(user, badge());
    await waitFor(() => expect(compactButton()).toBeTruthy());

    fireEvent.pointerDown(screen.getByRole('radiogroup'));
    expect(compactButton()).toBeTruthy();

    // A pointer event and nothing else: iOS Safari makes up no mouse events for a press on plain content.
    fireEvent.pointerDown(document.body);

    await waitFor(() => expect(compactButton()).toBeNull());
  });

  it('greys the button out while a reply is running', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<ContextWindowTag onClick={onClick} disabled />);

    await tap(user, badge().parentElement!);

    await waitFor(() => expect(compactButton()?.disabled).toBe(true));
    expect(onClick).not.toHaveBeenCalled();
  });
});
