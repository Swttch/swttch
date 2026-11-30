import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../features/loadSessionMessages', () => ({
  loadSessionMessages: vi.fn(),
}));
vi.mock('../../features/workflow-tracker', () => ({
  reconstructWorkflowTasks: vi.fn(),
}));
vi.mock('../../claude-process', () => ({
  isWorkflowRunning: vi.fn(() => false),
  getLiveWorkflowTask: vi.fn(() => undefined),
  rememberWorkflowAgents: vi.fn(),
}));

import { loadAndSendSession } from '../loadAndSendSession';
import { getLiveWorkflowTask, rememberWorkflowAgents } from '../../claude-process';
import { loadSessionMessages } from '../../features/loadSessionMessages';
import { reconstructWorkflowTasks } from '../../features/workflow-tracker';
import type { ConnectionManager } from '../../../ws/connection-manager';
import { MessageType } from '../../../shared';

const mockLoad = vi.mocked(loadSessionMessages);
const mockReconstruct = vi.mocked(reconstructWorkflowTasks);

interface SentMessage {
  type: string;
  payload: Record<string, unknown>;
}

let turnStartedAt: number | null = null;

function makeConnections(): { conn: ConnectionManager; sent: SentMessage[] } {
  const sent: SentMessage[] = [];
  const conn = {
    sendTo: (_id: string, type: string, payload: Record<string, unknown>) => {
      sent.push({ type, payload });
    },
    getTurnStartedAt: () => turnStartedAt,
  } as unknown as ConnectionManager;
  return { conn, sent };
}

describe('loadAndSendSession', () => {
  // The returned page is the latest slice; activeChain is the full history that
  // extends further back than the page.
  const pageMessages = [{ type: 'user', uuid: 'u99' }];
  const fullChain = [
    { type: 'assistant', uuid: 'u1' },
    { type: 'user', uuid: 'u99' },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockLoad.mockResolvedValue({
      messages: pageMessages,
      hasMore: true,
      hasNewer: false,
      reached: false,
      reset: false,
      oldestUuid: 'u99',
      total: 100,
      workflowChain: fullChain,
      lastReportedMode: null,
      sessionMissing: false,
    });
    mockReconstruct.mockResolvedValue([]);
  });

  it('forwards the pagination limit to loadSessionMessages (reclaim regression)', async () => {
    const { conn } = makeConnections();
    await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {
      limit: 1_000_000,
    });
    // signature: (workingDir, sessionId, beforeUuid, limit, afterUuid, aroundUuid, untilUuid)
    expect(mockLoad).toHaveBeenCalledWith('/work', 'sess-1', undefined, 1_000_000, undefined, undefined, undefined);
  });

  it('sends SESSION_LOADED with the paging fields and prepend=false on initial load', async () => {
    const { conn, sent } = makeConnections();
    await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {});

    const loaded = sent.find((m) => m.type === MessageType.SESSION_LOADED);
    expect(loaded?.payload).toMatchObject({
      sessionId: 'sess-1',
      hasMore: true,
      oldestUuid: 'u99',
      prepend: false,
    });
    // The full active chain stays backend-side — never forwarded to the webview.
    expect(loaded?.payload).not.toHaveProperty('activeChain');
  });

  it('reconstructs workflows from the full active chain, not just the page', async () => {
    const { conn } = makeConnections();
    await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {});
    expect(mockReconstruct).toHaveBeenCalledOnce();
    // Must receive the whole chain (u1 + u99), not the latest page (u99 only) —
    // otherwise workflows older than the page are dropped on reload.
    expect(mockReconstruct.mock.calls[0][0]).toEqual(fullChain);
  });

  // #673: a screen attaching in the middle of a turn is told when it began, so its
  // composer does not say "idle" over a CLI that is working.
  describe('the turn in flight', () => {
    afterEach(() => {
      turnStartedAt = null;
    });

    it('is sent with the session, as the time it began', async () => {
      turnStartedAt = 1_800_000_000_000;
      const { conn, sent } = makeConnections();

      await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {});

      const loaded = sent.find((m) => m.type === MessageType.SESSION_LOADED);
      expect(loaded?.payload.turnStartedAt).toBe(1_800_000_000_000);
    });

    it('is null when no turn is in flight', async () => {
      const { conn, sent } = makeConnections();
      await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {});
      expect(sent.find((m) => m.type === MessageType.SESSION_LOADED)?.payload.turnStartedAt).toBeNull();
    });

    it('is not sent with an older page, which is more of the same transcript', async () => {
      turnStartedAt = 1_800_000_000_000;
      const { conn, sent } = makeConnections();
      await loadAndSendSession('conn-1', conn, '/work', 'sess-1', { isOlderPage: true, beforeUuid: 'u1' });
      expect(sent.find((m) => m.type === MessageType.SESSION_LOADED)?.payload.turnStartedAt).toBeNull();
    });
  });

  // #673: a reload in the middle of a run is handed the task as the live stream has
  // it (a foreground agent's id arrives with its report, so the transcript cannot
  // say it yet), and a task that is not live is sent as it was rebuilt.
  // So a resume of one of them joins its row, though this process never heard the earlier runs (#782).
  it('hands the rebuilt tasks to the tracker to remember', async () => {
    const tasks = [{ toolUseId: 'toolu_a', taskId: 'a1', taskType: 'local_agent' }];
    mockReconstruct.mockResolvedValue(tasks as never);
    const { conn } = makeConnections();

    await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {});

    expect(rememberWorkflowAgents).toHaveBeenCalledWith(conn, 'sess-1', tasks);
  });

  describe('a task still running when the screen attaches', () => {
    const rebuilt = { toolUseId: 'toolu_a', name: 'agent', status: 'running', startedAt: 1, phases: [], agents: [] };
    const live = { ...rebuilt, taskId: 'a1b2c3', startedAt: 5 };

    it('is sent as the live stream has it', async () => {
      mockReconstruct.mockResolvedValue([rebuilt] as never);
      vi.mocked(getLiveWorkflowTask).mockReturnValue(live as never);
      const { conn, sent } = makeConnections();

      await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {});

      const progress = sent.filter((m) => m.type === MessageType.WORKFLOW_PROGRESS);
      expect(progress).toHaveLength(1);
      expect(progress[0].payload).toMatchObject({ toolUseId: 'toolu_a', taskId: 'a1b2c3' });
      expect(getLiveWorkflowTask).toHaveBeenCalledWith('sess-1', 'toolu_a');
    });

    it('is sent as rebuilt when the stream has no live one', async () => {
      mockReconstruct.mockResolvedValue([rebuilt] as never);
      vi.mocked(getLiveWorkflowTask).mockReturnValue(undefined);
      const { conn, sent } = makeConnections();

      await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {});

      const progress = sent.filter((m) => m.type === MessageType.WORKFLOW_PROGRESS);
      expect(progress[0].payload).not.toHaveProperty('taskId');
    });
  });

  // #433: the webview leaves a session URL on this flag, so it has to survive the
  // trip. A payload that drops it reads as "present" and the redirect never fires.
  it('carries sessionMissing through to the webview', async () => {
    mockLoad.mockResolvedValue({
      messages: [],
      hasMore: false,
      hasNewer: false,
      reached: false,
      reset: false,
      total: 0,
      workflowChain: [],
      lastReportedMode: null,
      sessionMissing: true,
    });

    const { conn, sent } = makeConnections();
    await loadAndSendSession('conn-1', conn, '/work', 'gone', {});

    const loaded = sent.find((m) => m.type === MessageType.SESSION_LOADED);
    expect(loaded?.payload).toMatchObject({ sessionId: 'gone', sessionMissing: true });
  });

  it('reports a session that loaded as present', async () => {
    const { conn, sent } = makeConnections();
    await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {});

    const loaded = sent.find((m) => m.type === MessageType.SESSION_LOADED);
    expect(loaded?.payload).toMatchObject({ sessionMissing: false });
  });

  it('marks prepend=true and skips workflow reconstruction for an older page', async () => {
    const { conn, sent } = makeConnections();
    await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {
      beforeUuid: 'u9',
      limit: 50,
      isOlderPage: true,
    });

    const loaded = sent.find((m) => m.type === MessageType.SESSION_LOADED);
    expect(loaded?.payload).toMatchObject({ prepend: true });
    expect(mockLoad).toHaveBeenCalledWith('/work', 'sess-1', 'u9', 50, undefined, undefined, undefined);
    expect(mockReconstruct).not.toHaveBeenCalled();
  });

  // #680: the transcript window asks for the page after an entry and the page around one.
  it('marks append=true and skips workflow reconstruction for a newer page', async () => {
    const { conn, sent } = makeConnections();
    await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {
      afterUuid: 'u9',
      limit: 50,
      isNewerPage: true,
    });

    const loaded = sent.find((m) => m.type === MessageType.SESSION_LOADED);
    expect(loaded?.payload).toMatchObject({ append: true, prepend: false, around: false });
    expect(mockLoad).toHaveBeenCalledWith('/work', 'sess-1', undefined, 50, 'u9', undefined, undefined);
    expect(mockReconstruct).not.toHaveBeenCalled();
  });

  it('marks around=true and skips workflow reconstruction for a page around an entry', async () => {
    const { conn, sent } = makeConnections();
    await loadAndSendSession('conn-1', conn, '/work', 'sess-1', {
      aroundUuid: 'u5',
      limit: 50,
      isAroundPage: true,
    });

    const loaded = sent.find((m) => m.type === MessageType.SESSION_LOADED);
    expect(loaded?.payload).toMatchObject({ around: true, append: false, prepend: false });
    expect(mockLoad).toHaveBeenCalledWith('/work', 'sess-1', undefined, 50, undefined, 'u5', undefined);
    expect(mockReconstruct).not.toHaveBeenCalled();
  });
});
