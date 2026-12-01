import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ClientEnv, MessageType } from '@/shared';
import { i18n } from '@/i18n';

let mockIdeAttached = true;
let mockClientEnv: ClientEnv = ClientEnv.JETBRAINS;
const sendMock = vi.fn();
const openDevToolsMock = vi.fn();
const openUrlMock = vi.fn();

vi.mock('@/contexts/SettingsContext', () => ({
  useSettingsOrNull: () => null,
  useSettings: () => ({ ideAttached: mockIdeAttached }),
}));

vi.mock('@/contexts/BridgeContext', () => ({
  useBridgeContext: () => ({ send: sendMock }),
}));

vi.mock('@/hooks/useBridge', () => ({
  useBridge: () => ({ send: sendMock }),
}));

vi.mock('@/adapters', () => ({
  getAdapter: () => ({ type: mockClientEnv, openDevTools: openDevToolsMock, openUrl: openUrlMock }),
}));

import { DevToolsRow } from '../DevToolsRow';

const t = (key: string) => i18n.t(`settings:ide.devTools.${key}`);

/** The settings window as it is opened over a conversation, or as a page of its own. */
function renderRow(overConversation = true) {
  const state = overConversation
    ? { backgroundLocation: { pathname: '/sessions/abc', search: '?workingDir=%2Fdemo' } }
    : null;
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[{ pathname: '/settings/ide', search: '?workingDir=%2Fdemo', state }]}>
        <DevToolsRow />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** The IDE answers the availability question, and the pairing request of the browser button. */
function ideAnswers(available: boolean) {
  sendMock.mockImplementation(async (type: string) => {
    if (type === MessageType.GET_DEV_TOOLS_AVAILABLE) return { status: 'ok', available };
    if (type === MessageType.ISSUE_LOCAL_PAIRING) return { status: 'ok', code: 'PAIR-1' };
    throw new Error(`unexpected ${type}`);
  });
}

beforeEach(() => {
  mockIdeAttached = true;
  mockClientEnv = ClientEnv.JETBRAINS;
  sendMock.mockReset();
  openDevToolsMock.mockReset();
  openUrlMock.mockReset();
  window.history.replaceState(null, '', '/settings/ide?workingDir=%2Fdemo');
});

describe('DevToolsRow', () => {
  it('opens the IDE DevTools where the IDE says they are available', async () => {
    ideAnswers(true);
    renderRow();

    const open = screen.getByRole('button', { name: t('label') });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);

    expect(openDevToolsMock).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('cannot be pressed before the IDE has answered', () => {
    sendMock.mockReturnValue(new Promise(() => {}));
    renderRow();

    const open = screen.getByRole('button', { name: t('label') });
    expect(open).toBeDisabled();
    fireEvent.click(open);
    expect(openDevToolsMock).not.toHaveBeenCalled();
  });

  // #690: opening DevTools there suspends every embedded browser until the IDE restarts.
  /** Presses the row's button where the IDE answers "not available", and waits for the explanation. */
  async function pressWhereBlocked(overConversation = true) {
    ideAnswers(false);
    renderRow(overConversation);
    const open = screen.getByRole('button', { name: t('label') });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    return screen.getByRole('dialog');
  }

  it('explains, and opens nothing, where DevTools would suspend the IDE browsers', async () => {
    const dialog = await pressWhereBlocked();

    expect(dialog).toHaveTextContent(t('blockedDialog.title'));
    expect(dialog).toHaveTextContent('Open DevTools');
    expect(openDevToolsMock).not.toHaveBeenCalled();
    expect(openUrlMock).not.toHaveBeenCalled();
  });

  it('keeps the Chrome inspection steps folded, with the values to type set apart', async () => {
    const dialog = await pressWhereBlocked();

    const details = dialog.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.querySelectorAll('li')).toHaveLength(5);
    const typed = [...details.querySelectorAll('code')].map((code) => code.textContent);
    expect(typed).toEqual([
      'Registry',
      'ide.browser.jcef.debug.port',
      '9222',
      'chrome://inspect/#devices',
      '-1',
    ]);
  });

  // In Arabic or Persian the sentence runs right to left; a value to type must not ("-1" read "1-").
  it('keeps each value to type in left-to-right order', async () => {
    const dialog = await pressWhereBlocked();

    for (const code of dialog.querySelectorAll('code')) expect(code).toHaveAttribute('dir', 'ltr');
  });

  it('closes without opening anything', async () => {
    await pressWhereBlocked();

    fireEvent.click(screen.getByRole('button', { name: t('blockedDialog.close') }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(openUrlMock).not.toHaveBeenCalled();
  });

  it('opens the conversation under the settings window in the web browser, paired', async () => {
    await pressWhereBlocked();

    fireEvent.click(screen.getByRole('button', { name: t('blockedDialog.openInBrowser') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(openUrlMock).toHaveBeenCalledOnce();
    const url = new URL(openUrlMock.mock.calls[0][0]);
    expect(url.pathname).toBe('/sessions/abc');
    expect(url.searchParams.get('workingDir')).toBe('/demo');
    expect(url.searchParams.get('pair')).toBe('PAIR-1');
    expect(openDevToolsMock).not.toHaveBeenCalled();
  });

  it('opens a new conversation when the settings are a page of their own', async () => {
    await pressWhereBlocked(false);

    fireEvent.click(screen.getByRole('button', { name: t('blockedDialog.openInBrowser') }));

    await waitFor(() => expect(openUrlMock).toHaveBeenCalledOnce());
    const url = new URL(openUrlMock.mock.calls[0][0]);
    expect(url.pathname).toBe('/sessions/new');
    expect(url.searchParams.get('workingDir')).toBe('/demo');
  });

  it('links to the JetBrains report, and stays open', async () => {
    await pressWhereBlocked();

    fireEvent.click(screen.getByRole('button', { name: t('blockedDialog.issueLink') }));

    expect(openUrlMock).toHaveBeenCalledWith('https://youtrack.jetbrains.com/issue/IJPL-261739');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('opens DevTools as ever when the question cannot be answered', async () => {
    sendMock.mockRejectedValue(new Error('timed out'));
    renderRow();

    const open = screen.getByRole('button', { name: t('label') });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);

    expect(openDevToolsMock).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['no IDE is attached', false, ClientEnv.BROWSER],
    ['a browser tab is on an IDE backend', true, ClientEnv.BROWSER],
  ])('is disabled, and asks nothing, when %s', (_name, attached, env) => {
    mockIdeAttached = attached;
    mockClientEnv = env;
    renderRow();

    expect(screen.getByRole('button', { name: t('label') })).toBeDisabled();
    expect(screen.getByText(t('unavailable'))).toBeInTheDocument();
    expect(sendMock).not.toHaveBeenCalled();
  });
});
