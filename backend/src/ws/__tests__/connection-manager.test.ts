import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import { ConnectionManager } from '../connection-manager';
import { ClientEnv } from '../../shared';
import { MessageType } from '../../shared';
import { SessionActivity } from '../../shared';
import { Claude } from '../../core/claude';

// connection-manager delegates process kills to Claude.killTree (process-group
// kill). Mock it here: unit tests use fake PIDs, and a real group
// signal aimed at a fake PID could hit an unrelated live process group on the
// test machine. Real-process coverage lives in kill-tree.integration.test.ts.
vi.mock('../../core/claude', () => ({
  Claude: { killTree: vi.fn() },
}));

function createMockWs(readyState = 1) {
  return {
    readyState,
    send: vi.fn(),
    close: vi.fn(),
  } as unknown as import('ws').WebSocket;
}

describe('ConnectionManager', () => {
  let cm: ConnectionManager;

  beforeEach(() => {
    cm = new ConnectionManager();
    vi.useFakeTimers();
  });

  describe('open CLI requests', () => {
    const askEvent = {
      type: 'control_request',
      request_id: 'req-1',
      request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 'tu-1' },
    };

    function sentTypes(ws: import('ws').WebSocket): string[] {
      return (ws.send as unknown as ReturnType<typeof vi.fn>).mock.calls.map(
        (c) => (JSON.parse(c[0] as string) as { type: string }).type,
      );
    }

    it('replays an unanswered request, unchanged, to a screen that attaches later', () => {
      cm.getOrCreateSession('sess-1');
      cm.rememberOpenRequest('sess-1', askEvent);

      const ws = createMockWs();
      const connId = cm.addConnection(ws);
      cm.subscribe(connId, 'sess-1');

      const sent = (ws.send as unknown as ReturnType<typeof vi.fn>).mock.calls
        .map((c) => JSON.parse(c[0] as string) as { type: string; payload: unknown })
        .filter((m) => m.type === MessageType.CLI_EVENT);
      expect(sent).toHaveLength(1);
      expect(sent[0].payload).toEqual(askEvent);
    });

    it('does not replay a request that was answered or cancelled', () => {
      cm.rememberOpenRequest('sess-1', askEvent);
      cm.rememberOpenRequest('sess-1', { ...askEvent, request_id: 'req-2' });
      cm.forgetOpenRequest('sess-1', 'req-1');
      cm.forgetOpenRequest('sess-1', 'req-2');
      expect(cm.hasOpenRequests('sess-1')).toBe(false);

      const ws = createMockWs();
      cm.subscribe(cm.addConnection(ws), 'sess-1');
      expect(sentTypes(ws)).not.toContain(MessageType.CLI_EVENT);
    });

    it('reports whether a person is being waited on, and forgets everything with the CLI', () => {
      expect(cm.hasOpenRequests('sess-1')).toBe(false);
      cm.rememberOpenRequest('sess-1', askEvent);
      expect(cm.hasOpenRequests('sess-1')).toBe(true);
      cm.clearOpenRequests('sess-1');
      expect(cm.hasOpenRequests('sess-1')).toBe(false);
    });

    it('ignores an event with no request id', () => {
      cm.rememberOpenRequest('sess-1', { type: 'control_request' });
      expect(cm.hasOpenRequests('sess-1')).toBe(false);
    });
  });

  describe('subscribe / unsubscribe', () => {
    it('should subscribe connection to session', () => {
      const ws = createMockWs();
      const connId = cm.addConnection(ws);
      cm.subscribe(connId, 'sess-1');

      const client = cm.getClient(connId);
      expect(client?.subscribedSessionId).toBe('sess-1');
    });

    it('should unsubscribe from previous session when subscribing to new one', () => {
      const ws = createMockWs();
      const connId = cm.addConnection(ws);
      cm.subscribe(connId, 'sess-1');
      cm.subscribe(connId, 'sess-2');

      const client = cm.getClient(connId);
      expect(client?.subscribedSessionId).toBe('sess-2');
    });

    it('should be no-op when subscribing to same session', () => {
      const ws = createMockWs();
      const connId = cm.addConnection(ws);
      cm.subscribe(connId, 'sess-1');
      cm.subscribe(connId, 'sess-1'); // no-op
      expect(cm.getClient(connId)?.subscribedSessionId).toBe('sess-1');
    });

    it('should unsubscribe and set subscribedSessionId to null', () => {
      const ws = createMockWs();
      const connId = cm.addConnection(ws);
      cm.subscribe(connId, 'sess-1');
      cm.unsubscribe(connId);
      expect(cm.getClient(connId)?.subscribedSessionId).toBeNull();
    });
  });

  // #604: the level picked with the slider belongs to the session, not to one process of it.
  describe('effort pick', () => {
    it('is none until the slider is moved, and outlives the process it was told to', () => {
      expect(cm.getEffortPick('sess-1')).toBeNull();
      cm.setEffortPick('sess-1', 'high');
      cm.setEffortLevel('sess-1', 'high');
      cm.setProcess('sess-1', null);
      // The process-bound record is cleared with the process; the session's pick is not.
      expect(cm.getEffortLevel('sess-1')).toBeNull();
      expect(cm.getEffortPick('sess-1')).toBe('high');
    });

    it('holds a pick made before the chat had a session and hands it to the first session, once', () => {
      const connId = cm.addConnection(createMockWs());
      cm.setPendingEffortPick(connId, 'max');
      cm.adoptPendingEffortPick(connId, 'sess-1');
      expect(cm.getEffortPick('sess-1')).toBe('max');

      // Used up: a later session of the same connection does not inherit it.
      cm.adoptPendingEffortPick(connId, 'sess-2');
      expect(cm.getEffortPick('sess-2')).toBeNull();
    });

    it('lets a held Auto clear an earlier pick, and leaves a session alone when nothing is held', () => {
      const connId = cm.addConnection(createMockWs());
      cm.setEffortPick('sess-1', 'low');
      cm.adoptPendingEffortPick(connId, 'sess-1');
      expect(cm.getEffortPick('sess-1')).toBe('low');

      cm.setPendingEffortPick(connId, null);
      cm.adoptPendingEffortPick(connId, 'sess-1');
      expect(cm.getEffortPick('sess-1')).toBeNull();
    });
  });

  // Issue #540: a handler that started before a disconnect resumes after the
  // connection was removed and subscribes the dead id, leaving a ghost "open".
  describe('subscribe from a removed connection (issue #540)', () => {
    it('ignores a late subscribe and keeps the session closed', () => {
      const connId = cm.addConnection(createMockWs());
      cm.removeConnection(connId);

      cm.subscribe(connId, 'sess-1');

      expect(cm.getSessionActivityPayload().open).not.toContain('sess-1');
    });

    it('does not leave a subscriber behind for the ghost id', () => {
      const connId = cm.addConnection(createMockWs());
      cm.removeConnection(connId);

      cm.subscribe(connId, 'sess-1');

      expect(cm.getOpenSessionIds()).toEqual([]);
    });

    it('still opens the session for a fresh connection after a ghost attempt', () => {
      const gone = cm.addConnection(createMockWs());
      cm.removeConnection(gone);
      cm.subscribe(gone, 'sess-1');

      const live = cm.addConnection(createMockWs());
      cm.subscribe(live, 'sess-1');

      expect(cm.getOpenSessionIds()).toEqual(['sess-1']);
      cm.removeConnection(live);
      expect(cm.getOpenSessionIds()).toEqual([]);
    });

    it('keeps the session open when only one of two clients closes', () => {
      const a = cm.addConnection(createMockWs());
      const b = cm.addConnection(createMockWs());
      cm.subscribe(a, 'sess-1');
      cm.subscribe(b, 'sess-1');

      cm.removeConnection(a);
      expect(cm.getOpenSessionIds()).toEqual(['sess-1']);

      cm.removeConnection(b);
      expect(cm.getOpenSessionIds()).toEqual([]);
    });
  });

  describe('broadcastToSession', () => {
    it('should send to all subscribers of a session', () => {
      const ws1 = createMockWs();
      const ws2 = createMockWs();
      const conn1 = cm.addConnection(ws1);
      const conn2 = cm.addConnection(ws2);
      cm.subscribe(conn1, 'sess-1');
      cm.subscribe(conn2, 'sess-1');

      cm.broadcastToSession('sess-1', 'TEST_EVENT', { data: 'hello' });

      expect(ws1.send).toHaveBeenCalled();
      expect(ws2.send).toHaveBeenCalled();
    });

    it('should exclude specified connection', () => {
      const ws1 = createMockWs();
      const ws2 = createMockWs();
      const conn1 = cm.addConnection(ws1);
      const conn2 = cm.addConnection(ws2);
      cm.subscribe(conn1, 'sess-1');
      cm.subscribe(conn2, 'sess-1');
      // Subscribing opens the session, which is announced to every connection
      // (issue #449). That is a different message from the one under test, so
      // the counters start from here.
      (ws1.send as ReturnType<typeof vi.fn>).mockClear();
      (ws2.send as ReturnType<typeof vi.fn>).mockClear();

      cm.broadcastToSession('sess-1', 'TEST_EVENT', {}, conn1);

      expect(ws1.send).not.toHaveBeenCalled();
      expect(ws2.send).toHaveBeenCalled();
    });

    it('should be no-op for non-existent session', () => {
      cm.broadcastToSession('nonexistent', 'TEST_EVENT');
      // No exception
    });
  });

  describe('broadcastToAll', () => {
    it('should send to all connections', () => {
      const ws1 = createMockWs();
      const ws2 = createMockWs();
      cm.addConnection(ws1);
      cm.addConnection(ws2);

      cm.broadcastToAll('GLOBAL_EVENT', { data: 'all' });

      expect(ws1.send).toHaveBeenCalled();
      expect(ws2.send).toHaveBeenCalled();
    });

    it('should not send to closed connections', () => {
      const wsOpen = createMockWs(1);
      const wsClosed = createMockWs(3); // CLOSED
      cm.addConnection(wsOpen);
      cm.addConnection(wsClosed);

      cm.broadcastToAll('EVENT');

      expect(wsOpen.send).toHaveBeenCalled();
      expect(wsClosed.send).not.toHaveBeenCalled();
    });
  });

  describe('shutdownAll', () => {
    it('should kill all session processes and close all connections', () => {
      const ws = createMockWs();
      cm.addConnection(ws);
      const mockProcess = { pid: 4242, kill: vi.fn(), once: vi.fn() } as unknown as import('child_process').ChildProcess;
      cm.setProcess('sess-1', mockProcess);

      cm.shutdownAll();

      expect(Claude.killTree).toHaveBeenCalledWith(mockProcess, 'SIGTERM');
      expect(ws.close).toHaveBeenCalled();
    });
  });

  describe('waiting for signalled CLIs to leave (graceful shutdown)', () => {
    type FakeCli = import('child_process').ChildProcess & EventEmitter;

    function createFakeCli(pid = 4242): FakeCli {
      return Object.assign(new EventEmitter(), {
        pid,
        exitCode: null as number | null,
        signalCode: null as NodeJS.Signals | null,
        kill: vi.fn(),
      }) as unknown as FakeCli;
    }

    function track(wait: Promise<void>): { done: boolean } {
      const state = { done: false };
      void wait.then(() => {
        state.done = true;
      });
      return state;
    }

    beforeEach(() => {
      vi.mocked(Claude.killTree).mockClear();
    });

    it('waits for the CLI that shutdownAll signalled until it reports close', async () => {
      const proc = createFakeCli();
      cm.setProcess('sess-1', proc);

      cm.shutdownAll();
      const state = track(cm.awaitSessionProcessExits(3_000));
      await vi.advanceTimersByTimeAsync(0);
      expect(state.done).toBe(false);

      proc.emit('close', null);
      await vi.advanceTimersByTimeAsync(0);
      expect(state.done).toBe(true);
    });

    it('still reaches a CLI that has not left with the exit sweep after shutdownAll', () => {
      const proc = createFakeCli();
      cm.setProcess('sess-1', proc);
      cm.shutdownAll();
      vi.mocked(Claude.killTree).mockClear();

      const killed = cm.killAllSessionProcesses('SIGKILL');

      expect(killed).toBe(1);
      expect(Claude.killTree).toHaveBeenCalledWith(proc, 'SIGKILL');
    });

    it('does not signal again, or wait for, a CLI that has already closed', async () => {
      const proc = createFakeCli();
      cm.setProcess('sess-1', proc);
      Object.assign(proc, { signalCode: 'SIGTERM' });
      proc.emit('close', null);

      cm.shutdownAll();
      const state = track(cm.awaitSessionProcessExits(3_000));
      await vi.advanceTimersByTimeAsync(0);

      expect(state.done).toBe(true);
      expect(Claude.killTree).not.toHaveBeenCalled();
    });

    it('waits for a CLI that exited but whose close has not fired yet', async () => {
      const proc = createFakeCli();
      cm.setProcess('sess-1', proc);
      Object.assign(proc, { exitCode: 0 });

      cm.shutdownAll();
      const state = track(cm.awaitSessionProcessExits(3_000));
      await vi.advanceTimersByTimeAsync(0);

      expect(state.done).toBe(false);
    });

    it('waits for a CLI the abandoned-session cleanup signalled just before shutdown', async () => {
      const proc = createFakeCli();
      const connId = cm.addConnection(createMockWs());
      cm.setKeepAlive(true);
      cm.subscribe(connId, 'sess-1');
      cm.setProcess('sess-1', proc);
      cm.removeConnection(connId);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(cm.getSession('sess-1')).toBeUndefined();

      cm.shutdownAll();
      const state = track(cm.awaitSessionProcessExits(3_000));
      await vi.advanceTimersByTimeAsync(0);

      expect(state.done).toBe(false);
    });

    it('waits for a CLI whose session let go of it before it closed', async () => {
      const proc = createFakeCli();
      cm.setProcess('sess-1', proc);
      cm.setProcess('sess-1', null);

      cm.shutdownAll();
      const state = track(cm.awaitSessionProcessExits(3_000));
      await vi.advanceTimersByTimeAsync(0);

      expect(state.done).toBe(false);
    });

    it('gives up after the timeout when a CLI never closes', async () => {
      cm.setProcess('sess-1', createFakeCli());
      cm.shutdownAll();
      const state = track(cm.awaitSessionProcessExits(3_000));

      await vi.advanceTimersByTimeAsync(2_999);
      expect(state.done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(state.done).toBe(true);
    });

    it('hands the idle shutdown to the host instead of exiting on its own', () => {
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
      exitSpy.mockClear();
      const hostShutdown = vi.fn();
      const proc = createFakeCli();
      cm.setIdleShutdownHandler(hostShutdown);
      cm.setProcess('sess-1', proc);

      cm.setKeepAlive(false);
      vi.advanceTimersByTime(60_001);

      expect(hostShutdown).toHaveBeenCalledTimes(1);
      expect(exitSpy).not.toHaveBeenCalled();
      exitSpy.mockRestore();
    });
  });

  describe('session process management', () => {
    it('should set and get process for session', () => {
      const proc = { kill: vi.fn(), once: vi.fn() } as unknown as import('child_process').ChildProcess;
      cm.getOrCreateSession('sess-1');
      cm.setProcess('sess-1', proc);
      expect(cm.getProcess('sess-1')).toBe(proc);
    });

    it('should return null for non-existent session process', () => {
      expect(cm.getProcess('nonexistent')).toBeNull();
    });
  });

  describe('sweepOrphanSessions', () => {
    const CLEANUP_GRACE = 30_000;
    const killTree = Claude.killTree as unknown as ReturnType<typeof vi.fn>;

    function makeProcess() {
      return { pid: 4242, kill: vi.fn(), once: vi.fn() } as unknown as import('child_process').ChildProcess;
    }

    beforeEach(() => {
      killTree.mockClear();
    });

    it('ends a CLI whose client vanished without ever unsubscribing', () => {
      // The shape of issue #479: the socket died in a way that produced no
      // `close`, so nothing said the tab was gone and the grace timer that
      // normally ends the session was never armed. The sweep is what makes the
      // reap happen on a timeout instead of on an event that never comes.
      const proc = makeProcess();
      const session = cm.getOrCreateSession('sess-1');
      cm.setProcess('sess-1', proc);
      expect(session.subscribers.size).toBe(0);

      expect(cm.sweepOrphanSessions()).toBe(1);

      vi.advanceTimersByTime(CLEANUP_GRACE + 1);
      expect(killTree).toHaveBeenCalledWith(proc);
    });

    it('leaves a session alone while a tab is still attached to it', () => {
      const proc = makeProcess();
      const connId = cm.addConnection(createMockWs());
      cm.subscribe(connId, 'sess-1');
      cm.setProcess('sess-1', proc);

      expect(cm.sweepOrphanSessions()).toBe(0);

      vi.advanceTimersByTime(CLEANUP_GRACE * 10);
      expect(killTree).not.toHaveBeenCalled();
    });

    it('spares a session with no CLI to end', () => {
      cm.getOrCreateSession('sess-1');

      expect(cm.sweepOrphanSessions()).toBe(0);

      vi.advanceTimersByTime(CLEANUP_GRACE + 1);
      expect(killTree).not.toHaveBeenCalled();
    });

    describe('a CLI that is mid-turn when its last tab goes (issue #605)', () => {
      function goneMidTurn() {
        // Another tab stays connected, so the backend's own idle shutdown stays out of it.
        cm.addConnection(createMockWs());
        const proc = makeProcess();
        const connId = cm.addConnection(createMockWs());
        cm.subscribe(connId, 'sess-1');
        cm.setProcess('sess-1', proc);
        cm.broadcastToSession('sess-1', MessageType.CLI_EVENT, { type: 'stream_event' });
        cm.removeConnection(connId);
        return proc;
      }

      it('is not ended while its stream is still going', () => {
        goneMidTurn();

        vi.advanceTimersByTime(CLEANUP_GRACE * 3);

        expect(killTree).not.toHaveBeenCalled();
      });

      it('is ended one grace period after its turn finishes', () => {
        const proc = goneMidTurn();
        vi.advanceTimersByTime(CLEANUP_GRACE * 2);

        cm.broadcastToSession('sess-1', MessageType.CLI_EVENT, { type: 'result' });
        vi.advanceTimersByTime(CLEANUP_GRACE + 1);

        expect(killTree).toHaveBeenCalledWith(proc);
      });

      it('is ended when the turn has gone quiet for good', () => {
        const proc = goneMidTurn();

        vi.advanceTimersByTime(6 * 60_000);

        expect(killTree).toHaveBeenCalledWith(proc);
      });

      it('is kept when a tab comes back mid-turn', () => {
        goneMidTurn();
        vi.advanceTimersByTime(CLEANUP_GRACE - 1_000);

        const back = cm.addConnection(createMockWs());
        cm.subscribe(back, 'sess-1');
        vi.advanceTimersByTime(CLEANUP_GRACE * 10);

        expect(killTree).not.toHaveBeenCalled();
      });
    });

    it('does not push an already-running grace period further out', () => {
      // Sweeps repeat on every heartbeat tick. If each one re-armed the timer,
      // a session would be swept forever and never actually cleaned up.
      const proc = makeProcess();
      const connId = cm.addConnection(createMockWs());
      cm.subscribe(connId, 'sess-1');
      cm.setProcess('sess-1', proc);
      cm.removeConnection(connId);

      vi.advanceTimersByTime(CLEANUP_GRACE - 1_000);
      expect(cm.sweepOrphanSessions()).toBe(0);
      expect(killTree).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1_001);
      expect(killTree).toHaveBeenCalledWith(proc);
    });

    it('keeps the CLI when a tab comes back inside the grace period', () => {
      // The whole reason for a grace rather than an immediate kill: a client
      // that reconnects is a client that never left, and its session must
      // survive being noticed as gone.
      const proc = makeProcess();
      cm.getOrCreateSession('sess-1');
      cm.setProcess('sess-1', proc);
      cm.sweepOrphanSessions();

      vi.advanceTimersByTime(CLEANUP_GRACE - 1);
      cm.subscribe(cm.addConnection(createMockWs()), 'sess-1');

      vi.advanceTimersByTime(CLEANUP_GRACE * 10);
      expect(killTree).not.toHaveBeenCalled();
      expect(cm.getProcess('sess-1')).toBe(proc);
    });
  });

  // `--permission-mode` only applies when the CLI is spawned, so the mode a live
  // process actually runs under has to be remembered to notice a later change (#172).
  describe('session permission mode', () => {
    it('should set and get the mode the live process was spawned with', () => {
      const proc = { kill: vi.fn(), once: vi.fn() } as unknown as import('child_process').ChildProcess;
      cm.setProcess('sess-1', proc);
      cm.setInputMode('sess-1', 'plan');
      expect(cm.getInputMode('sess-1')).toBe('plan');
    });

    it('should return null for a session that never spawned a process', () => {
      expect(cm.getInputMode('nonexistent')).toBeNull();
    });

    it('should clear the recorded mode when the process reference is cleared', () => {
      const proc = { kill: vi.fn(), once: vi.fn() } as unknown as import('child_process').ChildProcess;
      cm.setProcess('sess-1', proc);
      cm.setInputMode('sess-1', 'plan');

      // The CLI exited — the mode described THAT process, so it must not linger and
      // make the next spawn's mode look unchanged.
      cm.setProcess('sess-1', null);

      expect(cm.getInputMode('sess-1')).toBeNull();
    });
  });

  describe('buffer management', () => {
    it('should set and get buffer', () => {
      cm.getOrCreateSession('sess-1');
      cm.setBuffer('sess-1', 'partial data');
      expect(cm.getBuffer('sess-1')).toBe('partial data');
    });

    it('should return empty string for non-existent session buffer', () => {
      expect(cm.getBuffer('nonexistent')).toBe('');
    });
  });

  describe('getConnectionCount', () => {
    it('should return 0 when there are no connections', () => {
      expect(cm.getConnectionCount()).toBe(0);
    });

    it('should reflect the number of active connections', () => {
      cm.addConnection(createMockWs());
      cm.addConnection(createMockWs());
      expect(cm.getConnectionCount()).toBe(2);
    });

    it('should decrease when a connection is removed', () => {
      const connId = cm.addConnection(createMockWs());
      cm.addConnection(createMockWs());
      cm.removeConnection(connId);
      expect(cm.getConnectionCount()).toBe(1);
    });
  });

  describe('getConnectionStats', () => {
    it('classifies panelId connections as panels regardless of origin', () => {
      cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-1', 'http://localhost:63412');
      expect(cm.getConnectionStats()).toEqual({ total: 1, panels: 1, tunnels: 0, browsers: 0, panelIds: ['panel-1'] });
    });

    it('classifies *.trycloudflare.com origins without panelId as tunnels', () => {
      cm.addConnection(createMockWs(), ClientEnv.BROWSER, null, 'https://demo-tunnel.trycloudflare.com');
      expect(cm.getConnectionStats()).toEqual({ total: 1, panels: 0, tunnels: 1, browsers: 0, panelIds: [] });
    });

    it('classifies everything else as browsers (incl. missing origin)', () => {
      cm.addConnection(createMockWs(), ClientEnv.BROWSER, null, 'http://127.0.0.1:63412');
      cm.addConnection(createMockWs(), ClientEnv.BROWSER, null, null);
      expect(cm.getConnectionStats()).toEqual({ total: 2, panels: 0, tunnels: 0, browsers: 2, panelIds: [] });
    });

    it('counts a mixed set and tracks removals', () => {
      const panel = cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-1', null);
      cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-2', null);
      cm.addConnection(createMockWs(), ClientEnv.BROWSER, null, 'https://x.trycloudflare.com');
      cm.addConnection(createMockWs(), ClientEnv.BROWSER, null, 'http://localhost:63412');
      expect(cm.getConnectionStats()).toEqual({ total: 4, panels: 2, tunnels: 1, browsers: 1, panelIds: ['panel-1', 'panel-2'] });

      cm.removeConnection(panel);
      expect(cm.getConnectionStats()).toEqual({ total: 3, panels: 1, tunnels: 1, browsers: 1, panelIds: ['panel-2'] });
    });
  });

  describe('session activity / session counters', () => {
    /** A session with a tab watching it — what the streaming counter is about. */
    function watchedSession(sessionId: string): void {
      cm.subscribe(cm.addConnection(createMockWs()), sessionId);
    }

    it('counts sessions and the ones with a turn in flight', () => {
      watchedSession('sess-1');
      cm.getOrCreateSession('sess-2');
      expect(cm.getSessionCount()).toBe(2);
      expect(cm.getStreamingSessionCount()).toBe(0);

      cm.setSessionActivity('sess-1', SessionActivity.Running);
      expect(cm.getStreamingSessionCount()).toBe(1);

      cm.setSessionActivity('sess-1', SessionActivity.Idle);
      expect(cm.getStreamingSessionCount()).toBe(0);
    });

    it('counts a session blocked on the user as still in flight', () => {
      // The turn has not ended; it is waiting for an answer. Callers of this
      // counter are asking whether there is work that would be lost.
      watchedSession('sess-1');
      cm.setSessionActivity('sess-1', SessionActivity.Awaiting);

      expect(cm.getStreamingSessionCount()).toBe(1);
    });

    it('does not count a finished turn nobody has read yet', () => {
      watchedSession('sess-1');
      cm.setSessionActivity('sess-1', SessionActivity.Done);

      expect(cm.getStreamingSessionCount()).toBe(0);
    });

    it('does not call a session streaming when no client is attached to it', () => {
      // The reported failure was invisible because of this counter: a backend
      // holding a CLI whose client had vanished kept describing the session as
      // streaming, and everything downstream believed it (issue #479). Nobody
      // can see that turn or answer its prompts, so the honest answer is zero.
      const connId = cm.addConnection(createMockWs());
      cm.subscribe(connId, 'sess-1');
      cm.setSessionActivity('sess-1', SessionActivity.Running);
      expect(cm.getStreamingSessionCount()).toBe(1);

      cm.removeConnection(connId);

      expect(cm.getStreamingSessionCount()).toBe(0);
    });

    it('counts a session holding a live CLI with no client as orphaned', () => {
      const proc = { pid: 4242, kill: vi.fn(), once: vi.fn() } as unknown as import('child_process').ChildProcess;
      const connId = cm.addConnection(createMockWs());
      cm.subscribe(connId, 'sess-1');
      cm.setProcess('sess-1', proc);
      expect(cm.getOrphanSessionCount()).toBe(0);

      cm.removeConnection(connId);

      expect(cm.getOrphanSessionCount()).toBe(1);
    });

    it('does not call a client-less session orphaned when it has no CLI', () => {
      // An open-but-never-used chat tab leaves a record behind and costs
      // nothing; only a running process is worth reporting.
      cm.getOrCreateSession('sess-1');

      expect(cm.getOrphanSessionCount()).toBe(0);
    });

    it('ignores an activity change for an unknown session', () => {
      cm.setSessionActivity('nonexistent', SessionActivity.Running);
      expect(cm.getStreamingSessionCount()).toBe(0);
    });

    it('reports only the sessions that are doing something', () => {
      cm.getOrCreateSession('sess-1');
      cm.getOrCreateSession('sess-2');
      cm.getOrCreateSession('sess-3');
      cm.setSessionActivity('sess-1', SessionActivity.Running);
      cm.setSessionActivity('sess-3', SessionActivity.Done);

      // sess-2 is idle, and an idle session is left out rather than listed:
      // the map is pushed on every change and would otherwise grow with every
      // chat tab opened this run.
      expect(cm.getSessionActivity()).toEqual({
        'sess-1': SessionActivity.Running,
        'sess-3': SessionActivity.Done,
      });
    });

    it('announces an activity change to every connection', () => {
      const ws = createMockWs();
      cm.addConnection(ws);
      cm.getOrCreateSession('sess-1');
      const send = ws.send as ReturnType<typeof vi.fn>;
      send.mockClear();

      cm.setSessionActivity('sess-1', SessionActivity.Running);

      const sent = send.mock.calls.map((c) => JSON.parse(c[0] as string));
      const announcement = sent.find(
        (m: { type: string }) => m.type === MessageType.SESSION_ACTIVITY_CHANGED,
      );
      expect(announcement?.payload.activity).toEqual({ 'sess-1': SessionActivity.Running });
    });

    it('says nothing when the activity did not actually move', () => {
      const ws = createMockWs();
      cm.addConnection(ws);
      cm.getOrCreateSession('sess-1');
      cm.setSessionActivity('sess-1', SessionActivity.Running);
      const send = ws.send as ReturnType<typeof vi.fn>;
      send.mockClear();

      // The callers fire on events that repeat within one turn, so a repeat
      // must not put another copy on every socket.
      cm.setSessionActivity('sess-1', SessionActivity.Running);

      const sent = send.mock.calls.map((c) => JSON.parse(c[0] as string));
      expect(
        sent.filter((m: { type: string }) => m.type === MessageType.SESSION_ACTIVITY_CHANGED),
      ).toHaveLength(0);
    });

    it('takes a screen at its word when it says it is working', () => {
      cm.getOrCreateSession('sess-1');

      cm.reportSessionActivity('sess-1', SessionActivity.Running);

      expect(cm.getSessionActivity()).toEqual({ 'sess-1': SessionActivity.Running });
    });

    it('shows a turn running in the Claude desktop app, and what a screen says about the same session wins', () => {
      cm.setDesktopRunning(new Set(['desk-1', 'sess-1']));
      expect(cm.getSessionActivity()).toEqual({
        'desk-1': SessionActivity.Running,
        'sess-1': SessionActivity.Running,
      });

      cm.getOrCreateSession('sess-1');
      cm.reportSessionActivity('sess-1', SessionActivity.Awaiting);
      expect(cm.getSessionActivity()['sess-1']).toBe(SessionActivity.Awaiting);

      cm.setDesktopRunning(new Set());
      expect(cm.getSessionActivity()).toEqual({ 'sess-1': SessionActivity.Awaiting });
    });

    it('shows a session another program ran as running while it grows, then as unread until the person looks', () => {
      cm.setExternalRunning('child', true);
      expect(cm.getSessionActivity()).toEqual({ child: SessionActivity.Running });

      cm.setExternalDone('child', true);
      expect(cm.getSessionActivity()).toEqual({ child: SessionActivity.Running });

      cm.setExternalRunning('child', false);
      expect(cm.getSessionActivity()).toEqual({ child: SessionActivity.Done });

      cm.markSessionRead('child');
      expect(cm.getSessionActivity()).toEqual({});
    });

    it('tells every connection which sessions another window\'s backend holds, once per move (#711)', () => {
      const announce = vi.spyOn(cm as unknown as { announceSessions: () => void }, 'announceSessions');
      cm.setHeldElsewhere('held', true);
      cm.setHeldElsewhere('held', true);
      expect(cm.getSessionActivityPayload().heldElsewhere).toEqual(['held']);
      cm.setHeldElsewhere('held', false);
      cm.setHeldElsewhere('held', false);
      expect(cm.getSessionActivityPayload().heldElsewhere).toEqual([]);
      expect(announce).toHaveBeenCalledTimes(2);
    });

    // A tab that sent a message another window's backend holds opens a turn and ends it as soon as the message is
    // handed over (#711). That report must not hide that the turn is still running over there.
    it('keeps a turn another backend runs as running when a tab here reports its own turn done', () => {
      cm.setExternalRunning('held', true);
      cm.getOrCreateSession('held');
      cm.reportSessionActivity('held', SessionActivity.Running);
      cm.reportSessionActivity('held', SessionActivity.Idle); // the turn the tab opened ended: reads as done
      expect(cm.getSessionActivity()).toEqual({ held: SessionActivity.Running });

      // once the other program stops, the unread `done` shows
      cm.setExternalRunning('held', false);
      expect(cm.getSessionActivity()).toEqual({ held: SessionActivity.Done });
    });

    it('tells every connection when the unread state of a session another program ran moves, once per move', () => {
      const announce = vi.spyOn(cm as unknown as { announceSessions: () => void }, 'announceSessions');

      cm.setExternalDone('child', true);
      cm.setExternalDone('child', true);
      cm.markSessionRead('child');
      cm.markSessionRead('child');

      expect(announce).toHaveBeenCalledTimes(2);
    });

    it('takes a screen at its word when it says it is waiting on an answer', () => {
      cm.getOrCreateSession('sess-1');

      cm.reportSessionActivity('sess-1', SessionActivity.Awaiting);

      expect(cm.getSessionActivity()).toEqual({ 'sess-1': SessionActivity.Awaiting });
    });

    /**
     * The bug this whole path exists for.
     *
     * The backend used to decide a turn had started from the moment it wrote to
     * the CLI's stdin, which is blind to the turns the CLI starts by itself: a
     * background task finishing, a Stop hook, a message from another session.
     * The transcript animated and the row sat still (issue #456).
     */
    it('goes back to working when a screen says so with nobody having sent anything', () => {
      cm.getOrCreateSession('sess-1');
      cm.reportSessionActivity('sess-1', SessionActivity.Running);
      cm.reportSessionActivity('sess-1', SessionActivity.Idle);

      cm.reportSessionActivity('sess-1', SessionActivity.Running);

      expect(cm.getSessionActivity()).toEqual({ 'sess-1': SessionActivity.Running });
    });

    it('reads idle after working as a finished turn nobody has read', () => {
      cm.getOrCreateSession('sess-1');
      cm.reportSessionActivity('sess-1', SessionActivity.Running);

      cm.reportSessionActivity('sess-1', SessionActivity.Idle);

      expect(cm.getSessionActivity()).toEqual({ 'sess-1': SessionActivity.Done });
    });

    it('reads idle after waiting as a finished turn too', () => {
      // Cancelling a prompt ends the turn without it ever running again, and
      // that still leaves something on screen the user has not been back to.
      cm.getOrCreateSession('sess-1');
      cm.reportSessionActivity('sess-1', SessionActivity.Awaiting);

      cm.reportSessionActivity('sess-1', SessionActivity.Idle);

      expect(cm.getSessionActivity()).toEqual({ 'sess-1': SessionActivity.Done });
    });

    it('leaves an idle session idle when a screen reports idle', () => {
      // Every screen reports idle as it mounts, so a tab being moved, split or
      // reloaded says this. Reading it as a change would invent a finished turn.
      cm.getOrCreateSession('sess-1');

      cm.reportSessionActivity('sess-1', SessionActivity.Idle);

      expect(cm.getSessionActivity()).toEqual({});
    });

    it('leaves an unread session unread when a screen reports idle', () => {
      // Same mount report, arriving at a row that is already green. Clearing it
      // here would mark the session read without the user having looked.
      cm.getOrCreateSession('sess-1');
      cm.setSessionActivity('sess-1', SessionActivity.Done);

      cm.reportSessionActivity('sess-1', SessionActivity.Idle);

      expect(cm.getSessionActivity()).toEqual({ 'sess-1': SessionActivity.Done });
    });

    it('keeps a report that arrives before the session is subscribed', () => {
      // A screen reports as it mounts, and whether that beats the subscribe
      // carrying the same id is not something to depend on. Reports are sent on
      // movement, so a dropped one is not one stale message: nothing would say
      // `running` again until the turn ended.
      cm.reportSessionActivity('sess-1', SessionActivity.Running);

      expect(cm.getSessionActivity()).toEqual({ 'sess-1': SessionActivity.Running });
    });

    it('draws no row for a reported session no tab has open', () => {
      cm.reportSessionActivity('sess-1', SessionActivity.Running);

      expect(cm.getOpenSessionIds()).toEqual([]);
    });

    it('treats a turn that died as finished (process death safety net)', () => {
      const connId = cm.addConnection(createMockWs());
      cm.subscribe(connId, 'sess-1');
      cm.setSessionActivity('sess-1', SessionActivity.Running);
      expect(cm.getStreamingSessionCount()).toBe(1);

      cm.broadcastToSession('sess-1', MessageType.STREAM_END);

      expect(cm.getStreamingSessionCount()).toBe(0);
      expect(cm.getSessionActivity()).toEqual({ 'sess-1': SessionActivity.Done });
    });

    it('leaves an idle session alone on STREAM_END', () => {
      const connId = cm.addConnection(createMockWs());
      cm.subscribe(connId, 'sess-1');
      cm.getOrCreateSession('sess-1');

      cm.broadcastToSession('sess-1', MessageType.STREAM_END);

      // Nothing ran, so there is nothing finished for the user to go and read.
      expect(cm.getSessionActivity()).toEqual({});
    });

    it('does not end the turn on other broadcasts', () => {
      const connId = cm.addConnection(createMockWs());
      cm.subscribe(connId, 'sess-1');
      cm.setSessionActivity('sess-1', SessionActivity.Running);

      cm.broadcastToSession('sess-1', MessageType.CLI_EVENT, { type: 'assistant' });
      expect(cm.getStreamingSessionCount()).toBe(1);
    });

    it('reports a session as open only while some tab is subscribed', () => {
      const connId = cm.addConnection(createMockWs());
      cm.getOrCreateSession('sess-1');
      expect(cm.getOpenSessionIds()).toEqual([]);

      cm.subscribe(connId, 'sess-1');
      expect(cm.getOpenSessionIds()).toEqual(['sess-1']);

      cm.unsubscribe(connId);
      expect(cm.getOpenSessionIds()).toEqual([]);
    });

    it('announces the change when the first tab opens a session', () => {
      const ws = createMockWs();
      const connId = cm.addConnection(ws);
      const send = ws.send as ReturnType<typeof vi.fn>;
      send.mockClear();

      cm.subscribe(connId, 'sess-1');

      const sent = send.mock.calls.map((c) => JSON.parse(c[0] as string));
      const announcement = sent.find(
        (m: { type: string }) => m.type === MessageType.SESSION_ACTIVITY_CHANGED,
      );
      expect(announcement?.payload.open).toEqual(['sess-1']);
    });

    it('announces the change when the last tab closes a session', () => {
      const ws = createMockWs();
      const connId = cm.addConnection(ws);
      cm.subscribe(connId, 'sess-1');
      const send = ws.send as ReturnType<typeof vi.fn>;
      send.mockClear();

      cm.unsubscribe(connId);

      const sent = send.mock.calls.map((c) => JSON.parse(c[0] as string));
      const announcement = sent.find(
        (m: { type: string }) => m.type === MessageType.SESSION_ACTIVITY_CHANGED,
      );
      expect(announcement?.payload.open).toEqual([]);
    });

    it('clears a finished turn once the user has looked at it', () => {
      cm.getOrCreateSession('sess-1');
      cm.setSessionActivity('sess-1', SessionActivity.Done);

      cm.markSessionRead('sess-1');

      expect(cm.getSessionActivity()).toEqual({});
    });

    it('does not let a glance silence a session that is still working', () => {
      // Every host sends the read signal the moment its tab becomes the visible
      // one, which happens while sessions are running all the time.
      cm.getOrCreateSession('sess-1');
      cm.setSessionActivity('sess-1', SessionActivity.Running);

      cm.markSessionRead('sess-1');

      expect(cm.getSessionActivity()).toEqual({ 'sess-1': SessionActivity.Running });
    });
  });

  describe('keep-alive gate (idle shutdown)', () => {
    const IDLE_GRACE = 60_000;
    let exitSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
      exitSpy.mockClear();
    });

    afterEach(() => {
      exitSpy.mockRestore();
    });

    it('should idle-shutdown 60s after the last connection leaves (baseline)', () => {
      const connId = cm.addConnection(createMockWs());
      cm.removeConnection(connId);
      vi.advanceTimersByTime(IDLE_GRACE + 1);
      expect(exitSpy).toHaveBeenCalledWith(0);
    });

    it('should not schedule idle shutdown while keep-alive is enabled', () => {
      cm.setKeepAlive(true);
      const connId = cm.addConnection(createMockWs());
      cm.removeConnection(connId);
      vi.advanceTimersByTime(IDLE_GRACE + 1);
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it('should cancel an already-armed timer when keep-alive is enabled', () => {
      const connId = cm.addConnection(createMockWs());
      cm.removeConnection(connId); // arms the timer
      cm.setKeepAlive(true);
      vi.advanceTimersByTime(IDLE_GRACE + 1);
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it('should arm the timer on a false push with zero connections (prewarm-leak fix)', () => {
      // Fresh manager, no /ws connection was ever added: removeConnection never
      // fires, so without this push the backend would linger forever.
      cm.setKeepAlive(false);
      vi.advanceTimersByTime(IDLE_GRACE + 1);
      expect(exitSpy).toHaveBeenCalledWith(0);
    });

    it('should arm the timer when keep-alive is disabled at zero connections (keep-alive clamp)', () => {
      cm.setKeepAlive(true);
      cm.setKeepAlive(false);
      vi.advanceTimersByTime(IDLE_GRACE + 1);
      expect(exitSpy).toHaveBeenCalledWith(0);
    });

    it('should not arm the timer when keep-alive is disabled with live connections', () => {
      cm.addConnection(createMockWs());
      cm.setKeepAlive(false);
      vi.advanceTimersByTime(IDLE_GRACE + 1);
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it('should cancel the setKeepAlive(false)-armed timer when a connection arrives', () => {
      cm.setKeepAlive(false); // arms (zero connections)
      cm.addConnection(createMockWs());
      vi.advanceTimersByTime(IDLE_GRACE + 1);
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it('should report the gate state via isKeepAlive', () => {
      expect(cm.isKeepAlive()).toBe(false);
      cm.setKeepAlive(true);
      expect(cm.isKeepAlive()).toBe(true);
      cm.setKeepAlive(false);
      expect(cm.isKeepAlive()).toBe(false);
    });

    it('should boot with the gate up when constructed for standalone mode', () => {
      // ws-server passes !isJetBrainsMode: a standalone backend never arms the
      // idle timer — the operator owns its lifetime (Ctrl+C graceful shutdown).
      const standalone = new ConnectionManager(true);
      expect(standalone.isKeepAlive()).toBe(true);

      const connId = standalone.addConnection(createMockWs());
      standalone.removeConnection(connId);
      vi.advanceTimersByTime(IDLE_GRACE + 1);
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it('should keep the JetBrains boot default (gate down) with the no-arg constructor', () => {
      const jetbrains = new ConnectionManager();
      expect(jetbrains.isKeepAlive()).toBe(false);

      const connId = jetbrains.addConnection(createMockWs());
      jetbrains.removeConnection(connId);
      vi.advanceTimersByTime(IDLE_GRACE + 1);
      expect(exitSpy).toHaveBeenCalledWith(0);
    });
  });

  describe('pending editor context buffer', () => {
    it('should return the stashed payload on consume', () => {
      const payload = { absolutePath: '/abs/src/file.ts', relativePath: 'src/file.ts' };
      cm.setPendingEditorContext(payload);
      expect(cm.consumePendingEditorContext()).toEqual(payload);
    });

    it('should clear the buffer after a single consume', () => {
      cm.setPendingEditorContext({ absolutePath: '/abs/a.ts', relativePath: 'a.ts' });
      cm.consumePendingEditorContext();
      expect(cm.consumePendingEditorContext()).toBeNull();
    });

    it('should return null when nothing was stashed', () => {
      expect(cm.consumePendingEditorContext()).toBeNull();
    });

    it('should return null and clear after the 10s expiry window', () => {
      cm.setPendingEditorContext({ absolutePath: '/abs/a.ts', relativePath: 'a.ts' });
      vi.advanceTimersByTime(10_000 + 1);
      expect(cm.consumePendingEditorContext()).toBeNull();
    });

    it('should still return the payload just before expiry', () => {
      const payload = { absolutePath: '/abs/a.ts', relativePath: 'a.ts' };
      cm.setPendingEditorContext(payload);
      vi.advanceTimersByTime(9_999);
      expect(cm.consumePendingEditorContext()).toEqual(payload);
    });

    it('should overwrite an earlier pending payload with the latest one', () => {
      cm.setPendingEditorContext({ absolutePath: '/abs/old.ts', relativePath: 'old.ts' });
      const latest = { absolutePath: '/abs/new.ts', relativePath: 'new.ts' };
      cm.setPendingEditorContext(latest);
      expect(cm.consumePendingEditorContext()).toEqual(latest);
    });

    it('should replay a stashed payload to a newly added connection as EDITOR_CONTEXT', () => {
      const payload = { absolutePath: '/abs/src/file.ts', relativePath: 'src/file.ts', startLine: 10, endLine: 25 };
      cm.setPendingEditorContext(payload);

      const ws = createMockWs();
      cm.addConnection(ws);

      expect(ws.send).toHaveBeenCalledTimes(1);
      const sent = JSON.parse((ws.send as ReturnType<typeof vi.fn>).mock.calls[0][0]);
      expect(sent.type).toBe(MessageType.EDITOR_CONTEXT);
      expect(sent.payload).toEqual(payload);
    });

    it('should consume the buffer on replay so the next connection gets nothing', () => {
      cm.setPendingEditorContext({ absolutePath: '/abs/a.ts', relativePath: 'a.ts' });
      cm.addConnection(createMockWs());

      const ws2 = createMockWs();
      cm.addConnection(ws2);
      expect(ws2.send).not.toHaveBeenCalled();
    });

    it('should not replay an expired buffer to a newly added connection', () => {
      cm.setPendingEditorContext({ absolutePath: '/abs/a.ts', relativePath: 'a.ts' });
      vi.advanceTimersByTime(10_000 + 1);

      const ws = createMockWs();
      cm.addConnection(ws);
      expect(ws.send).not.toHaveBeenCalled();
    });
  });

  // Unlike the one-shot editor-context buffer above, the ide-selection buffer is
  // a persistent mirror of the currently-focused editor: it is peeked (not
  // consumed) and replayed to EVERY new connection so a reopened tool window /
  // reloaded webview restores the file context chip immediately.
  describe('last IDE selection buffer', () => {
    it('should return the stashed payload on get', () => {
      const payload = { absolutePath: '/abs/src/file.ts', relativePath: 'src/file.ts' };
      cm.setLastIdeSelection(payload);
      expect(cm.getLastIdeSelection()).toEqual(payload);
    });

    it('should NOT clear the buffer after get (peek, persists)', () => {
      const payload = { absolutePath: '/abs/a.ts', relativePath: 'a.ts' };
      cm.setLastIdeSelection(payload);
      cm.getLastIdeSelection();
      expect(cm.getLastIdeSelection()).toEqual(payload);
    });

    it('should return null when nothing was stashed', () => {
      expect(cm.getLastIdeSelection()).toBeNull();
    });

    it('should overwrite an earlier payload with the latest one', () => {
      cm.setLastIdeSelection({ absolutePath: '/abs/old.ts', relativePath: 'old.ts' });
      const latest = { absolutePath: '/abs/new.ts', relativePath: 'new.ts' };
      cm.setLastIdeSelection(latest);
      expect(cm.getLastIdeSelection()).toEqual(latest);
    });

    it('should replay a stashed payload to a newly added connection as IDE_SELECTION', () => {
      const payload = {
        absolutePath: '/abs/src/file.ts',
        relativePath: 'src/file.ts',
        startLine: 10,
        endLine: 25,
        selectedText: 'const x = 1;',
        workingDir: '/abs',
        isGitignored: false,
      };
      cm.setLastIdeSelection(payload);

      const ws = createMockWs();
      cm.addConnection(ws);

      expect(ws.send).toHaveBeenCalledTimes(1);
      const sent = JSON.parse((ws.send as ReturnType<typeof vi.fn>).mock.calls[0][0]);
      expect(sent.type).toBe(MessageType.IDE_SELECTION);
      expect(sent.payload).toEqual(payload);
    });

    it('should replay to EVERY new connection (not consumed on first replay)', () => {
      cm.setLastIdeSelection({ absolutePath: '/abs/a.ts', relativePath: 'a.ts' });

      const ws1 = createMockWs();
      cm.addConnection(ws1);
      const ws2 = createMockWs();
      cm.addConnection(ws2);

      expect(ws1.send).toHaveBeenCalledTimes(1);
      expect(ws2.send).toHaveBeenCalledTimes(1);
    });

    it('should not replay anything to a new connection when nothing was stashed', () => {
      const ws = createMockWs();
      cm.addConnection(ws);
      expect(ws.send).not.toHaveBeenCalled();
    });
  });

  // Panel-scoped pushes (editor-context / ide-selection) route to the TOP of a
  // focus-history STACK reported via PANEL_FOCUSED. Dead panels are pruned on push
  // and on removeConnection, so the top is always live and the panel focused
  // before a dead one resurfaces. getLastFocusedPanelId therefore requires a live
  // connection for the id (a focus for a panel with no connection is pruned away).
  describe('last focused panel routing', () => {
    it('should round-trip setLastFocusedPanelId / getLastFocusedPanelId (live panel)', () => {
      cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-1');
      cm.setLastFocusedPanelId('panel-1');
      expect(cm.getLastFocusedPanelId()).toBe('panel-1');
    });

    it('should return null when no panel has reported focus yet', () => {
      expect(cm.getLastFocusedPanelId()).toBeNull();
    });

    it('should surface the most-recently focused live panel (stack top)', () => {
      cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-1');
      cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-2');
      cm.setLastFocusedPanelId('panel-1');
      cm.setLastFocusedPanelId('panel-2');
      expect(cm.getLastFocusedPanelId()).toBe('panel-2');
    });

    it('surfaces the previously-focused live panel after the top panel dies', () => {
      cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-1');
      const c2 = cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-2');
      cm.setLastFocusedPanelId('panel-1');
      cm.setLastFocusedPanelId('panel-2'); // top = panel-2
      cm.removeConnection(c2); // panel-2 dies → pruned
      expect(cm.getLastFocusedPanelId()).toBe('panel-1'); // predecessor resurfaces
    });

    describe('getRevealTarget', () => {
      it('returns jcef + panelId when the top focused panel is a JCEF connection', () => {
        cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-1');
        cm.setLastFocusedPanelId('panel-1');
        expect(cm.getRevealTarget()).toEqual({ kind: 'jcef', panelId: 'panel-1' });
      });

      it('returns browser when the top focused panel is a browser connection', () => {
        cm.addConnection(createMockWs(), ClientEnv.BROWSER, 'panel-b');
        cm.setLastFocusedPanelId('panel-b');
        expect(cm.getRevealTarget()).toEqual({ kind: 'browser' });
      });

      it('returns none when nothing is focused/live', () => {
        expect(cm.getRevealTarget()).toEqual({ kind: 'none' });
      });
    });

    it('should clear lastFocusedPanelId when the focused panel connection is removed', () => {
      const ws = createMockWs();
      const connId = cm.addConnection(ws, ClientEnv.BROWSER, 'panel-1');
      cm.setLastFocusedPanelId('panel-1');

      cm.removeConnection(connId);

      expect(cm.getLastFocusedPanelId()).toBeNull();
    });

    it('should keep lastFocusedPanelId when a DIFFERENT panel connection is removed', () => {
      const wsFocused = createMockWs();
      cm.addConnection(wsFocused, ClientEnv.BROWSER, 'panel-1');
      const wsOther = createMockWs();
      const otherId = cm.addConnection(wsOther, ClientEnv.BROWSER, 'panel-2');
      cm.setLastFocusedPanelId('panel-1');

      cm.removeConnection(otherId);

      expect(cm.getLastFocusedPanelId()).toBe('panel-1');
    });

    it('should send ONLY to the focused panel connection when it is live', () => {
      const wsFocused = createMockWs();
      cm.addConnection(wsFocused, ClientEnv.BROWSER, 'panel-1');
      const wsOther = createMockWs();
      cm.addConnection(wsOther, ClientEnv.BROWSER, 'panel-2');
      cm.setLastFocusedPanelId('panel-1');

      cm.routeToFocusedOrBroadcast('TEST_EVENT', { data: 'hi' });

      expect(wsFocused.send).toHaveBeenCalledTimes(1);
      expect(wsOther.send).not.toHaveBeenCalled();
      const sent = JSON.parse((wsFocused.send as ReturnType<typeof vi.fn>).mock.calls[0][0]);
      expect(sent.type).toBe('TEST_EVENT');
      expect(sent.payload).toEqual({ data: 'hi' });
    });

    it('should fall back to broadcast when no panel focus is known', () => {
      const ws1 = createMockWs();
      cm.addConnection(ws1, ClientEnv.BROWSER, 'panel-1');
      const ws2 = createMockWs();
      cm.addConnection(ws2, ClientEnv.BROWSER, 'panel-2');
      // lastFocusedPanelId is null (cold start)

      cm.routeToFocusedOrBroadcast('TEST_EVENT', { data: 'hi' });

      expect(ws1.send).toHaveBeenCalledTimes(1);
      expect(ws2.send).toHaveBeenCalledTimes(1);
    });

    it('should fall back to broadcast when the focused panel has no live connection', () => {
      const ws1 = createMockWs();
      cm.addConnection(ws1, ClientEnv.BROWSER, 'panel-1');
      const ws2 = createMockWs();
      cm.addConnection(ws2, ClientEnv.BROWSER, 'panel-2');
      // Focus points at a panel that never opened a connection (e.g. stale id).
      cm.setLastFocusedPanelId('ghost-panel');

      cm.routeToFocusedOrBroadcast('TEST_EVENT', { data: 'hi' });

      expect(ws1.send).toHaveBeenCalledTimes(1);
      expect(ws2.send).toHaveBeenCalledTimes(1);
    });
  });

  // #753: splitting a chat editor tab shows the same panel in a second JCEF browser, which opens its
  // own socket with the same panelId. Closing either view must leave the other one reachable.
  describe('one panel shown by two views', () => {
    function twoViews() {
      const olderWs = createMockWs();
      const older = cm.addConnection(olderWs, ClientEnv.JETBRAINS, 'panel-1');
      const newerWs = createMockWs();
      const newer = cm.addConnection(newerWs, ClientEnv.JETBRAINS, 'panel-1');
      return { older, olderWs, newer, newerWs };
    }

    it('keeps the older view reachable after the newer one closes', () => {
      const { older, newer } = twoViews();

      cm.removeConnection(newer);

      expect(cm.getConnectionIdByPanelId('panel-1')).toBe(older);
    });

    it('keeps the newer view reachable after the older one closes', () => {
      const { older, newer } = twoViews();

      cm.removeConnection(older);

      expect(cm.getConnectionIdByPanelId('panel-1')).toBe(newer);
    });

    it('keeps the panel focused while one of its views is still open', () => {
      const { newer } = twoViews();
      cm.setLastFocusedPanelId('panel-1');

      cm.removeConnection(newer);

      expect(cm.getLastFocusedPanelId()).toBe('panel-1');
      expect(cm.getRevealTarget()).toEqual({ kind: 'jcef', panelId: 'panel-1' });
    });

    it('sends to the view that was focused last, not to the one that connected last', () => {
      const { older, newer } = twoViews();

      cm.setLastFocusedPanelId('panel-1', older);
      expect(cm.getConnectionIdByPanelId('panel-1')).toBe(older);

      cm.setLastFocusedPanelId('panel-1', newer);
      expect(cm.getConnectionIdByPanelId('panel-1')).toBe(newer);
    });

    it('falls back to the other view after the focused one closes', () => {
      const { older, newer } = twoViews();
      cm.setLastFocusedPanelId('panel-1', older);

      cm.removeConnection(older);

      expect(cm.getConnectionIdByPanelId('panel-1')).toBe(newer);
    });

    it('ignores a focus report from a connection that does not show the panel', () => {
      const { newer } = twoViews();
      const elsewhere = cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-2');

      cm.setLastFocusedPanelId('panel-1', elsewhere);

      expect(cm.getConnectionIdByPanelId('panel-1')).toBe(newer);
      expect(cm.getConnectionIdByPanelId('panel-2')).toBe(elsewhere);
    });

    it('delivers a native drop to the view that is left', () => {
      const { olderWs, newer } = twoViews();
      cm.removeConnection(newer);

      expect(cm.deliverNativeDrop('panel-1', [{ path: '/tmp/a.txt', type: 'file' }])).toBe(true);
      expect(olderWs.send).toHaveBeenCalledTimes(1);
    });

    it('forgets the panel once its last view closes', () => {
      const { older, newer } = twoViews();
      cm.setLastFocusedPanelId('panel-1');

      cm.removeConnection(newer);
      cm.removeConnection(older);

      expect(cm.getConnectionIdByPanelId('panel-1')).toBeNull();
      expect(cm.getLastFocusedPanelId()).toBeNull();
    });
  });

  // #753: a key or a file drop belongs to one view of a split tab, whichever was focused last, so the
  // IDE names the view and each view says which one it is when it connects.
  describe('a command that names its view', () => {
    const entries = [{ path: '/tmp/a.txt', type: 'file' as const }];

    function view(viewId: string | null) {
      const ws = createMockWs();
      const id = cm.addConnection(ws, ClientEnv.JETBRAINS, 'panel-1', null, viewId);
      return { id, ws };
    }

    it('goes to that view even when the other one was focused last', () => {
      const left = view('view-left');
      const right = view('view-right');
      cm.setLastFocusedPanelId('panel-1', left.id);

      expect(cm.getConnectionIdByPanelId('panel-1', 'view-right')).toBe(right.id);
    });

    it('drops a file on that view, not on the focused one', () => {
      const left = view('view-left');
      const right = view('view-right');
      cm.setLastFocusedPanelId('panel-1', left.id);

      expect(cm.deliverNativeDrop('panel-1', entries, 'view-right')).toBe(true);

      expect(right.ws.send).toHaveBeenCalledTimes(1);
      expect(left.ws.send).not.toHaveBeenCalled();
    });

    it('holds a dragged file for that view to flush', () => {
      const left = view('view-left');
      const right = view('view-right');
      cm.setLastFocusedPanelId('panel-1', left.id);

      expect(cm.setNativeDropStash('panel-1', entries, 'view-right')).toBe(true);

      expect(cm.takeNativeDropStash(right.id)).toEqual(entries);
      expect(cm.takeNativeDropStash(left.id)).toBeNull();
    });

    it('goes to the newest connection of that view after it reconnects', () => {
      view('view-left');
      const again = view('view-left');

      expect(cm.getConnectionIdByPanelId('panel-1', 'view-left')).toBe(again.id);
    });

    it('is not handed to another view when the named one is not connected', () => {
      view('view-left');

      expect(cm.getConnectionIdByPanelId('panel-1', 'view-right')).toBeNull();
      expect(cm.deliverNativeDrop('panel-1', entries, 'view-right')).toBe(false);
    });

    it('may go to a connection that never said which view it is', () => {
      const unnamed = view(null);

      expect(cm.getConnectionIdByPanelId('panel-1', 'view-left')).toBe(unnamed.id);
    });
  });

  describe('pickScheduledDeliveryTarget', () => {
    it('1: delivers through a live tab already subscribed to the session (no switch)', () => {
      const conn = cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-1');
      cm.subscribe(conn, 'sess-a');

      const target = cm.pickScheduledDeliveryTarget('sess-a');
      expect(target).toEqual({ connectionId: conn, needsSessionSwitch: false });
    });

    it('1: prefers the RESERVATION tab among several subscribers of the session', () => {
      const other = cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-other');
      cm.subscribe(other, 'sess-a');
      const own = cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-own');
      cm.subscribe(own, 'sess-a');

      const target = cm.pickScheduledDeliveryTarget('sess-a', 'panel-own');
      expect(target).toEqual({ connectionId: own, needsSessionSwitch: false });
    });

    it('2: the reservation tab is alive but on another session → switch it', () => {
      const own = cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-own');
      cm.subscribe(own, 'sess-other'); // showing a different conversation

      const target = cm.pickScheduledDeliveryTarget('sess-a', 'panel-own');
      expect(target).toEqual({ connectionId: own, needsSessionSwitch: true });
    });

    it('3: reservation tab is gone → fall back to the most-recently-focused live tab (switch it)', () => {
      const focused = cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-focused');
      cm.subscribe(focused, 'sess-other');
      cm.setLastFocusedPanelId('panel-focused');

      // Reservation's original tab 'panel-dead' never connected / already closed.
      const target = cm.pickScheduledDeliveryTarget('sess-a', 'panel-dead');
      expect(target).toEqual({ connectionId: focused, needsSessionSwitch: true });
    });

    it('4: no live tab at all → null (reservation kept for next attach)', () => {
      expect(cm.pickScheduledDeliveryTarget('sess-a', 'panel-dead')).toBeNull();
    });

    it('a subscribed tab wins over the focused-but-unsubscribed fallback', () => {
      const subscribed = cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-sub');
      cm.subscribe(subscribed, 'sess-a');
      const focusedElsewhere = cm.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'panel-foc');
      cm.subscribe(focusedElsewhere, 'sess-other');
      cm.setLastFocusedPanelId('panel-foc');

      // No reservation panelId → still picks the subscribed tab with no switch.
      const target = cm.pickScheduledDeliveryTarget('sess-a');
      expect(target).toEqual({ connectionId: subscribed, needsSessionSwitch: false });
    });
  });
});

describe('ConnectionManager — the session remembers its working directory', () => {
  /*
   * Whatever asks "which project is this session in?" reads it off the session
   * record, and per-project settings are the main caller. It was never filled:
   * getOrCreateSession only sets the directory when it CREATES the record, and
   * plenty of callers reach it first with nothing to give — so the answer was
   * always empty and only global settings were ever merged.
   *
   * Measured with `diffSurface: "ide"` set on a project: the backend logged
   * `workingDir=(none)`, read the global `built-in`, and opened the wrong diff.
   */
  let cm: ConnectionManager;

  beforeEach(() => {
    cm = new ConnectionManager();
  });

  it('records the directory a subscribe supplies', () => {
    const connId = cm.addConnection(createMockWs());

    cm.subscribe(connId, 'sess-1', '/tmp/project');

    expect(cm.getSession('sess-1')?.workingDir).toBe('/tmp/project');
  });

  it('fills in a directory on a session that was created without one', () => {
    // The case that actually broke: something touches the session first with
    // nothing to offer, and every later subscribe used to leave it empty.
    const connId = cm.addConnection(createMockWs());

    cm.getOrCreateSession('sess-early');
    expect(cm.getSession('sess-early')?.workingDir).toBe('');

    cm.subscribe(connId, 'sess-early', '/tmp/project');

    expect(cm.getSession('sess-early')?.workingDir).toBe('/tmp/project');
  });

  it('leaves it empty when no subscribe has supplied one', () => {
    const connId = cm.addConnection(createMockWs());

    cm.subscribe(connId, 'sess-2');

    expect(cm.getSession('sess-2')?.workingDir).toBe('');
  });

  it('does not let a later subscribe erase a directory already known', () => {
    // Several calls subscribe to the same session and most have nothing to give;
    // the one that knew must not be overwritten by one that does not.
    const first = cm.addConnection(createMockWs());
    const second = cm.addConnection(createMockWs());

    cm.subscribe(first, 'sess-3', '/tmp/project');
    cm.subscribe(second, 'sess-3');

    expect(cm.getSession('sess-3')?.workingDir).toBe('/tmp/project');
  });

  describe('native drop', () => {
    const entries = [{ path: '/tmp/a.txt', type: 'file' as const }];

    /** The NATIVE_DROP_ENTRIES payloads this connection was sent. */
    function deliveries(ws: ReturnType<typeof createMockWs>) {
      const send = (ws as unknown as { send: ReturnType<typeof vi.fn> }).send;
      return send.mock.calls
        .map((c) => JSON.parse(c[0] as string) as { type: string; payload: unknown })
        .filter((m) => m.type === MessageType.NATIVE_DROP_ENTRIES);
    }

    it('hands a landed drop straight to the panel, with no flush in between', () => {
      const ws = createMockWs();
      cm.addConnection(ws, ClientEnv.JETBRAINS, 'panel-1');

      expect(cm.deliverNativeDrop('panel-1', entries)).toBe(true);
      expect(deliveries(ws)).toHaveLength(1);
      expect(deliveries(ws)[0].payload).toEqual({ entries });
    });

    it('leaves nothing behind for a later flush to attach a second time', () => {
      const ws = createMockWs();
      const connId = cm.addConnection(ws, ClientEnv.JETBRAINS, 'panel-1');

      // CEF buffered the same files on drag-enter; the drop then landed on the
      // Swing layer. Without the clear, the page's flush would replay them.
      cm.setNativeDropStash('panel-1', entries);
      cm.deliverNativeDrop('panel-1', entries);

      expect(cm.takeNativeDropStash(connId)).toBeNull();
    });

    it('reports the panel it could not find rather than sending into the void', () => {
      const ws = createMockWs();
      cm.addConnection(ws, ClientEnv.JETBRAINS, 'panel-1');

      expect(cm.deliverNativeDrop('panel-does-not-exist', entries)).toBe(false);
      expect(deliveries(ws)).toHaveLength(0);
    });
  });

  // #673: a screen that attaches in the middle of a turn did not see it start, so it is
  // told when the turn began. The CLI's own output is the source, not what a screen
  // reported, since a reload is exactly the moment no screen has reported yet.
  describe('when the turn in flight began', () => {
    const T0 = 1_800_000_000_000;
    const cliEvent = (type: string) => ({ type });

    function session() {
      cm.getOrCreateSession('sess-t');
      cm.setProcess('sess-t', { pid: 1, once: vi.fn() } as never);
    }
    const emit = (type: string) => cm.broadcastToSession('sess-t', MessageType.CLI_EVENT, cliEvent(type));

    beforeEach(() => vi.setSystemTime(T0));

    it('is null for a session it does not know, or one with no live CLI', () => {
      expect(cm.getTurnStartedAt('nobody')).toBeNull();
      cm.getOrCreateSession('sess-t');
      expect(cm.getTurnStartedAt('sess-t')).toBeNull();
    });

    it('is null before the CLI has said anything', () => {
      session();
      expect(cm.getTurnStartedAt('sess-t')).toBeNull();
    });

    it('is the moment of the first event after the last result', () => {
      session();
      emit('assistant');
      vi.setSystemTime(T0 + 4_000);
      emit('stream_event');
      expect(cm.getTurnStartedAt('sess-t')).toBe(T0);
    });

    it('is null again once the turn ends with a result', () => {
      session();
      emit('assistant');
      emit('result');
      expect(cm.getTurnStartedAt('sess-t')).toBeNull();
    });

    // The notices that trail a result (hook notices, task events, rate limits) must not
    // turn a finished turn back into a running one: a page reloaded in the minutes after
    // a turn would be told to draw a stop button over a CLI that is idle.
    it('is not reopened by the events that trail a result', () => {
      session();
      emit('assistant');
      emit('result');
      emit('system');
      emit('rate_limit_event');
      emit('user');
      expect(cm.getTurnStartedAt('sess-t')).toBeNull();
    });

    // #782: a background agent keeps talking after the answer ended. Taken for a turn, a reload drew "Thinking" and a
    // stop button over a conversation that was idle, until the agent finished.
    it('is not begun by what a sub-agent says', () => {
      session();
      emit('assistant');
      emit('result');
      cm.broadcastToSession('sess-t', MessageType.CLI_EVENT, { type: 'assistant', parent_tool_use_id: 'toolu_agent' });
      cm.broadcastToSession('sess-t', MessageType.CLI_EVENT, { type: 'stream_event', parent_tool_use_id: 'toolu_agent' });
      expect(cm.getTurnStartedAt('sess-t')).toBeNull();
    });

    it('is not begun by an event that is not the model speaking', () => {
      session();
      emit('system');
      emit('rate_limit_event');
      expect(cm.getTurnStartedAt('sess-t')).toBeNull();
    });

    it('is the start of the next turn after a result, not the one before', () => {
      session();
      emit('assistant');
      emit('result');
      vi.setSystemTime(T0 + 60_000);
      emit('assistant');
      expect(cm.getTurnStartedAt('sess-t')).toBe(T0 + 60_000);
    });

    it('is null when the turn has gone quiet for longer than a turn can', () => {
      session();
      emit('assistant');
      vi.setSystemTime(T0 + 6 * 60_000);
      expect(cm.getTurnStartedAt('sess-t')).toBeNull();
    });

    it('stays set however quiet it is while a question waits for a person', () => {
      session();
      emit('assistant');
      cm.rememberOpenRequest('sess-t', { type: 'control_request', request_id: 'r1' });
      vi.setSystemTime(T0 + 30 * 60_000);
      expect(cm.getTurnStartedAt('sess-t')).toBe(T0);
    });

    it('is null once the CLI process is gone', () => {
      session();
      emit('assistant');
      cm.setProcess('sess-t', null);
      expect(cm.getTurnStartedAt('sess-t')).toBeNull();
    });
  });
});
