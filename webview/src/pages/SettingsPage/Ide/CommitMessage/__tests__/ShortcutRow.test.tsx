import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MessageType } from '@/shared';

const sendMock = vi.fn();
let ideAttached = true;

vi.mock('@/contexts/BridgeContext', () => ({
  useBridgeContext: () => ({ send: sendMock }),
}));

vi.mock('@/contexts/WorkingDirContext', () => ({
  useWorkingDirOrNull: () => ({ workingDirectory: '/demo' }),
}));

vi.mock('@/contexts/SettingsContext', () => ({
  useSettings: () => ({ ideAttached }),
}));

import { ShortcutRow } from '../ShortcutRow';

const held = (text: string | null, conflicts: string[] = []) => ({ shortcut: { available: true, text, conflicts } });

const row = () => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ShortcutRow />
  </QueryClientProvider>
);

const recorder = () => screen.getByRole('button', { name: 'Shortcut' });

beforeEach(() => {
  ideAttached = true;
  sendMock.mockReset();
});

describe('Commit message shortcut row (#763)', () => {
  it("shows the shortcut the way the IDE writes it", async () => {
    sendMock.mockResolvedValue(held('⌥⌘G'));
    render(row());

    await waitFor(() => expect(recorder()).toHaveTextContent('⌥⌘G'));
    expect(sendMock).toHaveBeenCalledWith(MessageType.GET_COMMIT_MESSAGE_SHORTCUT, { workingDir: '/demo' });
  });

  it('hands a recorded combination to the IDE and shows its answer', async () => {
    sendMock.mockResolvedValueOnce(held(null)).mockResolvedValueOnce(held('⌥⌘G'));
    render(row());
    await waitFor(() => expect(recorder()).toBeEnabled());

    fireEvent.click(recorder());
    fireEvent.keyDown(recorder(), { key: '©', code: 'KeyG', altKey: true, metaKey: true });

    await waitFor(() => expect(recorder()).toHaveTextContent('⌥⌘G'));
    expect(sendMock).toHaveBeenLastCalledWith(MessageType.SET_COMMIT_MESSAGE_SHORTCUT, {
      shortcut: 'Alt+Meta+G',
      workingDir: '/demo',
    });
  });

  it('removes the shortcut, and offers that only when one is set', async () => {
    sendMock.mockResolvedValueOnce(held('⌥⌘G')).mockResolvedValueOnce(held(null));
    render(row());

    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument());
    expect(sendMock).toHaveBeenLastCalledWith(MessageType.SET_COMMIT_MESSAGE_SHORTCUT, {
      shortcut: null,
      workingDir: '/demo',
    });
  });

  it('names the other actions on the same keys', async () => {
    sendMock.mockResolvedValue(held('⌘G', ['Find Next', 'Go to Line']));
    render(row());

    expect(await screen.findByText(/Find Next, Go to Line/)).toBeInTheDocument();
  });

  it('says so when the IDE could not save it, and keeps what is in effect', async () => {
    sendMock.mockResolvedValueOnce(held('⌥⌘G')).mockResolvedValueOnce({ error: 'Unsupported key combination: Alt+∂' });
    render(row());
    await waitFor(() => expect(recorder()).toHaveTextContent('⌥⌘G'));

    fireEvent.click(recorder());
    fireEvent.keyDown(recorder(), { key: '∂', altKey: true });

    expect(await screen.findByText(/Unsupported key combination/)).toBeInTheDocument();
    expect(recorder()).toHaveTextContent('⌥⌘G');
  });

  it('asks nothing and takes no input without an IDE', () => {
    ideAttached = false;
    render(row());

    expect(recorder()).toBeDisabled();
    expect(sendMock).not.toHaveBeenCalled();
  });
});
