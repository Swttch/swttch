import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { WorkflowTask } from '@/shared';

const sendMock = vi.fn();
vi.mock('@/hooks/useBridge', () => ({
  useBridge: () => ({ send: sendMock }),
}));

// The session that started the task, named in the lookup so a task gone from the runtime directory is found beside it.
vi.mock('@/contexts/SessionContext', () => ({
  useSessionContext: () => ({ currentSessionId: 'sess-1' }),
}));

let workingDirectory: string | null = '/private/tmp/ccg-demo';
vi.mock('@/contexts/WorkingDirContext', () => ({
  useWorkingDirOrNull: () => (workingDirectory === null ? null : { workingDirectory }),
}));

import { useResolvedTaskOutputFile, useTaskOutputFileLookup } from '../useResolvedTaskOutputFile';
import { MessageType } from '@/shared';
import { createTestQueryClient, makeQueryWrapper } from '@/hooks/queries/__tests__/testQueryClient';

function makeTask(overrides: Partial<WorkflowTask> = {}): WorkflowTask {
  return {
    toolUseId: 'toolu_1',
    taskType: 'local_agent',
    name: 'demo',
    status: 'running',
    startedAt: 0,
    phases: [],
    agents: [],
    ...overrides,
  };
}

describe('useResolvedTaskOutputFile', () => {
  beforeEach(() => {
    // Reset, not cleared: an answer one test queued must not be the next one's.
    sendMock.mockReset();
    workingDirectory = '/private/tmp/ccg-demo';
  });

  it('returns a command\'s task.outputFile directly without calling the resolver', () => {
    const client = createTestQueryClient();
    const task = makeTask({ taskType: 'local_bash', taskId: 'b1', outputFile: '/tmp/tasks/b1.output' });
    const { result } = renderHook(() => useResolvedTaskOutputFile(task), {
      wrapper: makeQueryWrapper(client),
    });

    expect(result.current).toBe('/tmp/tasks/b1.output');
    expect(sendMock).not.toHaveBeenCalled();
  });

  // #782: the file the CLI names for a subagent is empty on Windows and gone once the tmp root is cleared, while the
  // record beside the session holds the conversation either way.
  describe('a subagent whose output file is named', () => {
    const named = (overrides: Partial<WorkflowTask> = {}) =>
      makeTask({ taskId: 'a1', status: 'completed', outputFile: '/tmp/tasks/a1.output', ...overrides });
    const lookup = (task: WorkflowTask) =>
      renderHook((current: WorkflowTask) => useTaskOutputFileLookup(current), {
        wrapper: makeQueryWrapper(createTestQueryClient()),
        initialProps: task,
      });

    it('reads the record beside the session', async () => {
      sendMock.mockResolvedValue({ path: '/cfg/projects/p/sess-1/subagents/agent-a1.jsonl' });
      const { result } = lookup(named());

      await waitFor(() => expect(result.current.path).toBe('/cfg/projects/p/sess-1/subagents/agent-a1.jsonl'));
      expect(sendMock).toHaveBeenCalledWith(MessageType.FIND_BG_TASK_OUTPUT_PATH, {
        taskId: 'a1',
        workingDir: '/private/tmp/ccg-demo',
        sessionId: 'sess-1',
      });
    });

    it('reads the named file when the session keeps no record', async () => {
      sendMock.mockResolvedValue({ path: null });
      const { result } = lookup(named());

      await waitFor(() => expect(result.current.path).toBe('/tmp/tasks/a1.output'));
      expect(result.current.unavailable).toBe(false);
    });

    it('reads the named file when the lookup fails', async () => {
      sendMock.mockRejectedValue(new Error('timeout'));
      const { result } = lookup(named());

      await waitFor(() => expect(result.current.path).toBe('/tmp/tasks/a1.output'));
    });

    it('names no file until the answer is in, so an empty one is never shown first', () => {
      sendMock.mockReturnValue(new Promise(() => {}));
      const { result } = lookup(named());

      expect(result.current).toEqual({ path: undefined, unavailable: false });
    });

    it('reads the named file at once when there is nothing to ask by', () => {
      const { result } = lookup(named({ taskId: undefined }));

      expect(result.current.path).toBe('/tmp/tasks/a1.output');
      expect(sendMock).not.toHaveBeenCalled();
    });

    it('asks once more when the agent ends, in case its record appeared after the last answer', async () => {
      sendMock.mockResolvedValueOnce({ path: null });
      sendMock.mockResolvedValue({ path: '/cfg/agent-a1.jsonl' });
      const { result, rerender } = lookup(named({ status: 'running' }));
      await waitFor(() => expect(result.current.path).toBe('/tmp/tasks/a1.output'));

      rerender(named({ status: 'completed' }));

      await waitFor(() => expect(result.current.path).toBe('/cfg/agent-a1.jsonl'));
      expect(sendMock).toHaveBeenCalledTimes(2);
    });
  });

  it('resolves the path via FIND_BG_TASK_OUTPUT_PATH by taskId when outputFile is missing', async () => {
    sendMock.mockResolvedValue({ path: '/tmp/claude-501/x/tasks/a1e4a6.output' });
    const client = createTestQueryClient();
    const { result } = renderHook(
      () => useResolvedTaskOutputFile(makeTask({ outputFile: undefined, taskId: 'a1e4a6' })),
      { wrapper: makeQueryWrapper(client) },
    );

    await waitFor(() => expect(result.current).toBe('/tmp/claude-501/x/tasks/a1e4a6.output'));
    expect(sendMock).toHaveBeenCalledWith(MessageType.FIND_BG_TASK_OUTPUT_PATH, {
      taskId: 'a1e4a6',
      workingDir: '/private/tmp/ccg-demo',
      sessionId: 'sess-1',
    });
  });

  it('does not call the resolver when taskId is unknown', () => {
    const client = createTestQueryClient();
    const { result } = renderHook(() => useResolvedTaskOutputFile(makeTask({ outputFile: undefined, taskId: undefined })), {
      wrapper: makeQueryWrapper(client),
    });

    expect(sendMock).not.toHaveBeenCalled();
    expect(result.current).toBeUndefined();
  });

  it('does not call the resolver when the working directory is unknown', () => {
    workingDirectory = null;
    const client = createTestQueryClient();
    const { result } = renderHook(
      () => useResolvedTaskOutputFile(makeTask({ outputFile: undefined, taskId: 'a1e4a6' })),
      { wrapper: makeQueryWrapper(client) },
    );

    expect(sendMock).not.toHaveBeenCalled();
    expect(result.current).toBeUndefined();
  });

  // #673: whether the lookup has come to nothing, so a finished task with no file
  // is not shown as one whose file is still on the way.
  describe('useTaskOutputFileLookup', () => {
    const lookup = (task: WorkflowTask) =>
      renderHook(() => useTaskOutputFileLookup(task), { wrapper: makeQueryWrapper(createTestQueryClient()) });

    it('is unavailable for a finished task with no id to look it up by', () => {
      const { result } = lookup(makeTask({ status: 'failed', taskId: undefined, outputFile: undefined }));
      expect(result.current).toEqual({ path: undefined, unavailable: true });
    });

    it('is unavailable for a finished task whose file was asked for and not found', async () => {
      sendMock.mockResolvedValue({ path: null });
      const { result } = lookup(makeTask({ status: 'completed', taskId: 'gone1', outputFile: undefined }));
      await waitFor(() => expect(result.current.unavailable).toBe(true));
    });

    it('is not unavailable while the file is still being asked for', () => {
      sendMock.mockReturnValue(new Promise(() => {}));
      const { result } = lookup(makeTask({ status: 'completed', taskId: 'pending1', outputFile: undefined }));
      expect(result.current.unavailable).toBe(false);
    });

    it('is never unavailable for a task that is still running', () => {
      const { result } = lookup(makeTask({ status: 'running', taskId: undefined, outputFile: undefined }));
      expect(result.current.unavailable).toBe(false);
    });

    it('is not unavailable when the path is known', () => {
      const { result } = lookup(makeTask({ taskType: 'local_bash', status: 'completed', outputFile: '/tmp/tasks/b1.output' }));
      expect(result.current).toEqual({ path: '/tmp/tasks/b1.output', unavailable: false });
    });
  });
});
