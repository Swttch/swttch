import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBridge } from './useBridge';
import { useWorkingDirOrNull } from '@/contexts/WorkingDirContext';
import { useSessionContext } from '@/contexts/SessionContext';
import { MessageType } from '@/shared';
import type { WorkflowTask } from '@/shared';

/**
 * A backgrounded Agent/Task's `outputFile` normally arrives on the immediate
 * tool_result right after launch (`onImmediateResult` in workflow-tracker.ts,
 * parsing "output_file: <path>" out of the "Async agent launched" text). But
 * when an already-running agent is *resumed* (via SendMessage), the CLI fires
 * a fresh `task_started` with a new tool_use_id — a brand new WorkflowTask
 * with no memory of the original launch's outputFile, and no "Async agent
 * launched" text of its own for `onImmediateResult` to parse (issue #383).
 * That left such a task's `outputFile` — and with it, the whole live-watch
 * subscription — unavailable until the terminal `task_notification` finally
 * supplies it, so the detail modal showed nothing for the task's entire
 * active run.
 *
 * The backend can find the file by `taskId` alone, through the
 * `FIND_BG_TASK_OUTPUT_PATH` RPC. Which of that answer and the event stream's
 * `outputFile` wins depends on the kind of task: see useTaskOutputFileLookup.
 */
export function useResolvedTaskOutputFile(task: WorkflowTask): string | undefined {
  return useTaskOutputFileLookup(task).path;
}

/**
 * The same lookup, plus whether it has come to nothing. A task that is over and
 * has no file to be found (a cancelled agent's result names no agent id to look
 * it up by, or the runtime directory was cleared) would otherwise sit on "starting"
 * for good, as though its file were still on the way (#673).
 *
 * A subagent is asked about even when the CLI named its output file: that file is
 * empty on Windows and gone once the tmp root is cleared, while the record beside
 * the session holds the conversation either way (#782). The named file is read
 * when the backend finds no record. A command's output has no record, so its named
 * file is read as it is.
 */
export function useTaskOutputFileLookup(task: WorkflowTask): { path: string | undefined; unavailable: boolean } {
  const { send } = useBridge();
  const { workingDirectory } = useWorkingDirOrNull() ?? { workingDirectory: null };
  const { currentSessionId } = useSessionContext();
  const isAgent = task.taskType === 'local_agent';
  const taskId = isAgent || !task.outputFile ? task.taskId : undefined;
  const asks = !!taskId && !!workingDirectory;

  const { data, isFetched, refetch } = useQuery({
    queryKey: ['bg-task-output-path', taskId, workingDirectory, currentSessionId],
    queryFn: async (): Promise<string | null> => {
      const res = await send<{ path: string | null }>(MessageType.FIND_BG_TASK_OUTPUT_PATH, {
        taskId,
        workingDir: workingDirectory,
        // Names where a subagent's record is kept.
        sessionId: currentSessionId,
      });
      return res.path;
    },
    enabled: asks,
    // The file may not exist yet in the first instant after launch — keep
    // checking while running, same cadence as the transcript refetch below it.
    refetchInterval: task.status === 'running' ? 2000 : false,
    staleTime: 2000,
  });

  // The asking above stops when the task ends, so ask once more then: a short
  // task's record may have appeared after the last answer.
  const isRunning = task.status === 'running';
  const wasRunning = useRef(isRunning);
  useEffect(() => {
    if (wasRunning.current && !isRunning && asks) void refetch();
    wasRunning.current = isRunning;
  }, [isRunning, asks, refetch]);

  // A subagent's named file waits for the answer, so an empty one is not shown first.
  const found = data ?? undefined;
  const path = isAgent
    ? found ?? (asks && !isFetched ? undefined : task.outputFile)
    : task.outputFile ?? found;
  // Over, and nowhere to look (no id to ask by) or asked and not found.
  const unavailable =
    path === undefined && task.status !== 'running' && (!task.taskId || (isFetched && !data));
  return { path, unavailable };
}
