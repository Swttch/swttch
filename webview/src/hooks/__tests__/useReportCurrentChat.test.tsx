import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { MessageType } from '@/shared';

// #777: the chat screen the user is on is "the current page" a change of a default applies to.
const sendRaw = vi.fn();
vi.mock('@/api/bridge/Bridge', () => ({ getBridge: () => ({ sendRaw, onConnectionChange: () => () => undefined }) }));
vi.mock('@/contexts/WorkingDirContext', () => ({ useWorkingDirOrNull: () => ({ workingDirectory: '/repo' }) }));

import { useReportCurrentChat } from '../useReportCurrentChat';

type Entry = string | { pathname: string; state?: unknown };

const on = (entry: Entry) =>
  renderHook(() => useReportCurrentChat(), {
    wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter>,
  });
const reports = () => sendRaw.mock.calls.map(([message]) => [message.type, message.payload]);

describe('useReportCurrentChat', () => {
  beforeEach(() => {
    sendRaw.mockClear();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  });

  it('says which session the screen in front shows, and says so again when it gains focus', () => {
    on('/sessions/s1');
    window.dispatchEvent(new Event('focus'));

    const report = [MessageType.SET_CURRENT_CHAT, { sessionId: 's1', workingDir: '/repo' }];
    expect(reports()).toEqual([report, report]);
  });

  it('says a chat not started yet has no session', () => {
    on('/sessions/new');

    expect(reports()).toEqual([[MessageType.SET_CURRENT_CHAT, { sessionId: null, workingDir: '/repo' }]]);
  });

  it('is still that chat under settings opened over it', () => {
    on({ pathname: '/settings/appearance', state: { backgroundLocation: { pathname: '/sessions/s1' } } });
    document.dispatchEvent(new Event('pointerdown'));

    expect(reports()[reports().length - 1]).toEqual([MessageType.SET_CURRENT_CHAT, { sessionId: 's1', workingDir: '/repo' }]);
  });

  it('says nothing from a settings tab, so the chat before it stays the current one', () => {
    on('/settings/appearance');
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('pointerdown'));

    expect(reports()).toEqual([]);
  });

  it('does not claim to be in front when it opens behind another screen', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);

    on('/sessions/s1');

    expect(reports()).toEqual([]);
  });
});
