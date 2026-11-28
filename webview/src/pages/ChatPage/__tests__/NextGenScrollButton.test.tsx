import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { NextGenScrollButton } from '../NextGenScrollButton';

vi.mock('@/i18n', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

const SCROLL = 'chatPage.scrollToBottom';
const NEEDED = 'chatPage.inputNeeded';

function renderButton(props: Partial<React.ComponentProps<typeof NextGenScrollButton>> = {}) {
  const onClick = vi.fn();
  const view = render(<NextGenScrollButton visible isStreaming={false} inputNeeded={false} onClick={onClick} {...props} />);
  return { ...view, onClick };
}

describe('NextGenScrollButton', () => {
  it('goes to the newest content when pressed', () => {
    const { onClick } = renderButton();

    fireEvent.click(screen.getByRole('button', { name: SCROLL }));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('working-mark')).toBeNull();
  });

  it('shows the working dots while a reply is being written', () => {
    renderButton({ isStreaming: true });

    expect(screen.getByTestId('working-mark').getAttribute('data-activity')).toBe('default');
    expect(screen.getByRole('button', { name: SCROLL })).toBeTruthy();
  });

  it('says that input is needed while a card waits, a running turn or not', () => {
    const { onClick } = renderButton({ inputNeeded: true, isStreaming: true });

    fireEvent.click(screen.getByTestId('scroll-to-input-needed'));

    expect(screen.getByText(NEEDED)).toBeTruthy();
    expect(screen.queryByTestId('working-mark')).toBeNull();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('stays mounted but out of reach while the chat follows (input needed: %s)', (inputNeeded) => {
    const { container } = renderButton({ visible: false, inputNeeded, isStreaming: true });
    const button = container.querySelector('button')!;

    expect(button.className).toContain('invisible');
    expect(button.getAttribute('aria-hidden')).toBe('true');
    expect(button.tabIndex).toBe(-1);
    expect(screen.queryByTestId('working-mark')).toBeNull();
    expect(screen.queryByTestId('scroll-to-input-needed')).toBeNull();
  });
});
