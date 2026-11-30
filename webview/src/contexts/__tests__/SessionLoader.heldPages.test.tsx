import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { MessageType } from '@/shared';

/**
 * On iOS a page that would move what is being read waits until scrolling has stopped (#747). A page that goes in below
 * the reader moves nothing and is shown at once, so that they do not scroll over the stretch it fills.
 */

type Handler = (message: { payload: Record<string, unknown> }) => void;

const handlers = new Map<string, Handler>();
const mockSubscribe = vi.fn((type: string, handler: Handler) => {
  handlers.set(type, handler);
  return () => handlers.delete(type);
});

const gate = vi.hoisted(() => ({ gapAbove: false }));
vi.mock('@/config/environment', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isIOS: () => true,
}));
vi.mock('@/utils/gapWall', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isGapAboveView: () => gate.gapAbove,
}));

let mockCurrentSessionId: string | null = 'long';

vi.mock('../BridgeContext', () => ({
  BridgeProvider: ({ children }: { children: React.ReactNode }) => children,
  useBridgeContext: () => ({ subscribe: mockSubscribe, send: vi.fn(), isConnected: true }),
}));

vi.mock('../ApiContext', () => ({
  ApiProvider: ({ children }: { children: React.ReactNode }) => children,
  useApi: () => ({ sessions: { load: vi.fn().mockResolvedValue(undefined) } }),
  useApiContext: () => ({ isConnected: true }),
}));

vi.mock('../SessionContext', () => ({
  SessionProvider: ({ children }: { children: React.ReactNode }) => children,
  useSessionContext: () => ({
    loadSessions: vi.fn(),
    sessions: [],
    currentSessionId: mockCurrentSessionId,
    navigateToNewSession: vi.fn(),
    mergeSession: vi.fn(),
    isNewlyCreatedSession: () => false,
    setSessionState: vi.fn(),
    syncEffectiveMode: vi.fn(),
  }),
}));

const mockLoadMessages = vi.fn();
const mockPrepend = vi.fn();
const mockAppend = vi.fn();
const mockJump = vi.fn();
vi.mock('../ChatStreamContext', () => ({
  ChatStreamProvider: ({ children }: { children: React.ReactNode }) => children,
  useChatStreamContext: () => ({
    loadMessages: mockLoadMessages,
    refreshMessages: vi.fn(),
    prependOlderMessages: mockPrepend,
    appendNewerMessages: mockAppend,
    jumpToMessages: mockJump,
    resetForSessionSwitch: vi.fn(),
  }),
}));

vi.mock('../SettingsContext', () => ({
  SettingsProvider: ({ children }: { children: React.ReactNode }) => children,
  useSettings: () => ({ settings: {} }),
  useSettingsOrNull: () => ({ settings: {} }),
}));

vi.mock('../WorkingDirContext', () => ({
  WorkingDirProvider: ({ children }: { children: React.ReactNode }) => children,
  useWorkingDir: () => ({ workingDirectory: '/work' }),
  readWorkingDirFromUrl: () => '/work',
}));

import { SessionLoader } from '../AppProviders';
import { noteScroll } from '@/utils/scrollGate';

function arrived(payload: Record<string, unknown>): void {
  const handler = handlers.get(MessageType.SESSION_LOADED);
  if (!handler) throw new Error('SESSION_LOADED handler was never registered');
  act(() => handler({ payload: { sessionId: 'long', messages: [{ type: 'user', uuid: 'u1' }], hasMore: true, ...payload } }));
}

/** No `scrollend` here: the gate opens once it gives up waiting for one. */
function stopScrolling(): void {
  act(() => {
    vi.advanceTimersByTime(3000);
  });
}

describe('SessionLoader: a page that arrives while an iPhone is being scrolled', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    handlers.clear();
    gate.gapAbove = false;
    mockCurrentSessionId = 'long';
    render(<SessionLoader><div /></SessionLoader>);
  });

  afterEach(() => {
    // Nothing is left waiting for the next test.
    stopScrolling();
    vi.useRealTimers();
  });

  it('holds an older page until scrolling stops', () => {
    noteScroll(500, 1000);
    arrived({ prepend: true, beforeUuid: 'u2' });
    expect(mockPrepend).not.toHaveBeenCalled();

    stopScrolling();
    expect(mockPrepend).toHaveBeenCalledTimes(1);
  });

  it('shows a newer page below the reader at once', () => {
    noteScroll(500, 1000);
    arrived({ append: true });

    expect(mockAppend).toHaveBeenCalledTimes(1);
  });

  it('holds a newer page the reader has already passed', () => {
    gate.gapAbove = true;
    noteScroll(500, 1000);
    arrived({ append: true });
    expect(mockAppend).not.toHaveBeenCalled();

    stopScrolling();
    expect(mockAppend).toHaveBeenCalledTimes(1);
  });

  it('drops a held page once the transcript it belonged to has been replaced', () => {
    noteScroll(500, 1000);
    arrived({ prepend: true, beforeUuid: 'u2' });
    // The newest page again, as after a reconnection: what is held is another run of messages now.
    arrived({});
    stopScrolling();

    expect(mockLoadMessages).toHaveBeenCalledTimes(1);
    expect(mockPrepend).not.toHaveBeenCalled();
  });

  it('drops a held page once a jump has taken its place', () => {
    noteScroll(500, 1000);
    arrived({ prepend: true, beforeUuid: 'u2' });
    arrived({ around: true });
    stopScrolling();

    expect(mockJump).toHaveBeenCalledTimes(1);
    expect(mockPrepend).not.toHaveBeenCalled();
  });
});
