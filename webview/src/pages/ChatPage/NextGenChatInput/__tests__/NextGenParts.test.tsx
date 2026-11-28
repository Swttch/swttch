import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { NextGenSendButton } from '../NextGenSendButton';
import { EffortSuffix } from '../EffortSuffix';
import { modeMenuOrder, nextModeInMenu } from '../modeMenuOrder';
import { MODE_CYCLE, getAvailableModes } from '@/types/chatInput';
import { ModeSelectPanel } from '../../ChatInput/ModeSelectPanel';

vi.mock('@/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n')>()),
  useTranslation: () => ({ t: (k: string) => k }),
}));

const effort = vi.hoisted(() => ({
  current: { supportsEffort: true, def: { label: 'High' }, ultracodeEnabled: false },
}));
vi.mock('@/hooks/useEffort', () => ({ useEffort: () => effort.current }));

const SEND = 'chatInput.actionButtons.sendMessage';
const STOP = 'chatInput.actionButtons.stopGenerating';

function renderButton(props: Partial<React.ComponentProps<typeof NextGenSendButton>> = {}) {
  const onSubmit = vi.fn();
  const onStop = vi.fn();
  const view = render(
    <NextGenSendButton
      isActive={false}
      disabled={false}
      hasValue={false}
      hasContent={false}
      sendKey="↵"
      onSubmit={onSubmit}
      onStop={onStop}
      {...props}
    />,
  );
  return { ...view, onSubmit, onStop };
}

describe('NextGenSendButton', () => {
  it('takes no place while there is nothing to send and nothing to stop', () => {
    const { container } = renderButton();

    expect(container.firstChild).toBeNull();
  });

  it('stops a running turn while the composer is empty', () => {
    const { onStop } = renderButton({ isActive: true });

    fireEvent.click(screen.getByRole('button', { name: STOP }));

    expect(onStop).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: SEND })).toBeNull();
  });

  it('sends what is in the composer, a running turn or not', () => {
    const { onSubmit } = renderButton({ isActive: true, hasValue: true, hasContent: true });

    fireEvent.click(screen.getByRole('button', { name: SEND }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: STOP })).toBeNull();
  });

  it('shows the send button, not pressable, while an upload is still under way', () => {
    renderButton({ hasContent: true });

    expect(screen.getByRole<HTMLButtonElement>('button', { name: SEND }).disabled).toBe(true);
  });
});

describe('modeMenuOrder', () => {
  it('lists the modes in the order the desktop app does', () => {
    expect(modeMenuOrder(getAvailableModes(false, true))).toEqual(['auto', 'ask_before_edit', 'auto_edit', 'plan', 'bypass']);
  });

  it('lists only the modes that are available', () => {
    expect(modeMenuOrder(getAvailableModes(true, false))).toEqual(['ask_before_edit', 'auto_edit', 'plan']);
  });

  it('goes round the modes in the menu order under Shift+Tab', () => {
    const available = getAvailableModes(false, true);
    const visited = ['auto' as const];
    let mode = nextModeInMenu('auto', available);
    while (mode !== 'auto' && visited.length <= available.length) {
      visited.push(mode as 'auto');
      mode = nextModeInMenu(mode, available);
    }

    expect(visited).toEqual(modeMenuOrder(available));
  });

  it('steps over a mode that is not available, and starts at the top from one', () => {
    const available = getAvailableModes(true, false);

    expect(nextModeInMenu('plan', available)).toBe('ask_before_edit');
    expect(nextModeInMenu('bypass', available)).toBe('ask_before_edit');
  });

  it('leaves no mode out of the menu', () => {
    expect([...modeMenuOrder(MODE_CYCLE)].sort()).toEqual([...MODE_CYCLE].sort());
  });
});

describe('the default mark in the mode menu', () => {
  const MARK = 'chatInput.modeSelectPanel.default';
  const modes = modeMenuOrder(getAvailableModes(false, true));

  it('stands on the mode the settings open a new session in, and only there', () => {
    render(<ModeSelectPanel modes={modes} currentMode="plan" onSelect={() => {}} defaultMode="bypass" />);

    expect(screen.getAllByText(MARK)).toHaveLength(1);
    expect(screen.getByText(MARK).closest('button')?.textContent).toContain('Bypass permissions');
  });

  it('is left out when the settings name no default', () => {
    render(<ModeSelectPanel modes={modes} currentMode="plan" onSelect={() => {}} defaultMode={null} />);

    expect(screen.queryByText(MARK)).toBeNull();
  });
});

describe('EffortSuffix', () => {
  it('writes the level the model panel shows', () => {
    effort.current = { supportsEffort: true, def: { label: 'Auto' }, ultracodeEnabled: false };
    render(<EffortSuffix />);

    expect(screen.getByText('Auto')).toBeTruthy();
  });

  it('names Ultracode alone', () => {
    effort.current = { supportsEffort: true, def: { label: 'Ultracode - xhigh + workflows' }, ultracodeEnabled: true };
    render(<EffortSuffix />);

    expect(screen.getByText('Ultracode')).toBeTruthy();
  });

  it('writes nothing for a model without effort levels', () => {
    effort.current = { supportsEffort: false, def: { label: 'Auto' }, ultracodeEnabled: false };
    const { container } = render(<EffortSuffix />);

    expect(container.firstChild).toBeNull();
  });
});
