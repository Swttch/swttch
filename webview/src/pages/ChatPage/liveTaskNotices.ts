import { toInstance } from '@/dto/common';
import { LoadedMessageDto } from '@/types';
import type { WorkflowTask } from '@/shared';
import { isCliTaskSummary, isTaskNoticeEntry, taskNoticeOf, type TaskNotice } from './transcript/taskNotice';
import { runStartOf, taskRunNumber, type EndedRun } from '@/utils/workflowFormat';

/** The CLI's own word for what a task was, as its summary says it ("Agent "x" completed"). */
function kindWord(task: WorkflowTask): string {
  // The CLI writes a stop of anything but an agent as a "Task" ("Task "x" was stopped by the user"), as the record shows.
  if (task.status === 'stopped' && task.taskType !== 'local_agent') return 'Task';
  switch (task.taskType) {
    case 'local_agent':
      return 'Agent';
    case 'local_bash':
      return 'Background command';
    default:
      return 'Workflow';
  }
}

/**
 * Whether the CLI ran the task in the foreground to its end (a subagent whose report Claude waited for). It writes no
 * notice for such a task, so none is drawn: the line would say "background", and be gone after a reload. The latest
 * thing the CLI said counts: its last start, since a resumed agent starts again, or a later move to the background.
 */
function ranInForeground(task: WorkflowTask): boolean {
  const started = task.events?.task_started;
  if (started?.[started.length - 1]?.['is_backgrounded'] !== false) return false;
  return !task.events?.task_updated?.some(
    (event) => (event['patch'] as { is_backgrounded?: unknown } | undefined)?.is_backgrounded === true,
  );
}

/**
 * The call that started the run, which its recorded notice names: the one the task was launched by, or the one that
 * resumed the agent.
 */
function callOf(run: WorkflowTask): string {
  const started = run.events?.task_started;
  const id = started?.[started.length - 1]?.['tool_use_id'];
  return typeof id === 'string' ? id : run.toolUseId;
}

/** Which of that call's notices this run's is, from 1: only a run in the background gets one. */
function noticeNumber(run: WorkflowTask): number {
  const call = callOf(run);
  const same = run.events?.task_started?.filter(
    (event) => event['is_backgrounded'] !== false && (event['tool_use_id'] ?? run.toolUseId) === call,
  );
  return same?.length || 1;
}

/**
 * How long the run took: the CLI's own figure, which its recorded notice carries too (a resumed run's is not counted
 * from the launch). Until that has come for this run, what the screen measured.
 */
function durationOf(run: WorkflowTask): number | undefined {
  const started = run.events?.task_started;
  const told = run.events?.task_notification;
  // The last word kept may still be about an earlier run: it names the call that run was started by.
  if (told && told['tool_use_id'] === started?.[started.length - 1]?.['tool_use_id']) {
    const own = (told['usage'] as { duration_ms?: unknown } | undefined)?.duration_ms;
    if (typeof own === 'number') return own;
  }
  return run.endedAt !== undefined ? Math.max(0, run.endedAt - runStartOf(run)) : undefined;
}

/**
 * The sentence the CLI's notice will say of the run. A command's event carries that sentence already; an agent's
 * carries its report, or why it failed, so the sentence is made as the CLI makes it.
 */
function summaryOf(run: EndedRun): string {
  const description = (run.description ?? run.name).replace(/"/g, "'");
  if (run.endedWithOwnWork && run.status === 'completed') {
    return `Agent "${description}" is waiting on its own background work`;
  }
  const event = run.events?.task_notification;
  const said = event && event['tool_use_id'] === callOf(run) ? event['summary'] : undefined;
  const told = typeof said === 'string' ? said : '';
  if (told && isCliTaskSummary(told)) return told;
  const subject = `${kindWord(run)} "${description}"`;
  if (run.status === 'stopped') return `${subject} was stopped`;
  if (run.status !== 'failed') return `${subject} completed`;
  return told && told !== description ? `${subject} failed: ${told}` : `${subject} failed`;
}

/** The notice the CLI will write for an ended task, built from what the screen heard, in the shape it writes it. */
function noticeOf(task: EndedRun): LoadedMessageDto {
  const duration = durationOf(task);
  const summary = summaryOf(task);
  const usage = duration !== undefined ? `\n<usage><duration_ms>${duration}</duration_ms></usage>` : '';
  return toInstance(LoadedMessageDto, {
    type: 'user',
    uuid: `live-task-notice-${task.toolUseId}${taskRunNumber(task) > 1 ? `-${taskRunNumber(task)}` : ''}`,
    timestamp: task.endedAt !== undefined ? new Date(task.endedAt).toISOString() : undefined,
    origin: { kind: 'task-notification' },
    message: {
      role: 'user',
      content: `<task-notification>\n<task-id>${task.taskId ?? ''}</task-id>\n<tool-use-id>${task.toolUseId}</tool-use-id>\n<status>${task.status}</status>\n<summary>${summary}</summary>${usage}\n</task-notification>`,
    },
  });
}

/**
 * The messages with the notice of each run whose end was seen happen, where it arrived. The CLI writes that notice
 * into the session only later (it is read back after a reload), so until then the desktop app's line has to be
 * drawn from what the screen heard. A run whose notice is already among the messages gets no second one.
 */
export function withLiveTaskNotices(
  messages: LoadedMessageDto[],
  endedRuns: readonly EndedRun[] | undefined,
): LoadedMessageDto[] {
  messages = placedByTime(messages);
  if (!endedRuns || endedRuns.length === 0) return messages;
  const present: TaskNotice[] = [];
  for (const message of messages) {
    const notice = taskNoticeOf(message);
    if (notice) present.push(notice);
  }
  // Not by the agent's id: the notices of its earlier runs carry that too, and the screen may have heard only this one.
  const recorded = (run: WorkflowTask) => present.filter((n) => n.toolUseId === callOf(run)).length;
  const missing = endedRuns.filter(
    (run) => run.status !== 'running' && !ranInForeground(run) && recorded(run) < noticeNumber(run),
  );
  if (missing.length === 0) return messages;

  const result = [...messages];
  for (const task of [...missing].sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0))) {
    const notice = noticeOf(task);
    const at = task.endedAt;
    // Before the first message that is later than the end, as the record will have it; at the end when none is.
    let index = result.length;
    if (at !== undefined) {
      const later = result.findIndex((m) => m.timestamp !== undefined && Date.parse(m.timestamp) > at);
      if (later !== -1) index = later;
    }
    result.splice(index, 0, notice);
  }
  return result;
}

/**
 * A notice that reached Claude in the middle of a turn is written into the session after the message that was
 * sent meanwhile, but with the time it really arrived. The desktop app draws it where that time falls, so a notice
 * written after a later send is moved to before the first message that is later than it.
 */
export function placedByTime(messages: LoadedMessageDto[]): LoadedMessageDto[] {
  const late = (m: LoadedMessageDto, at: number) => m.timestamp !== undefined && Date.parse(m.timestamp) > at;
  let result = messages;
  messages.forEach((notice) => {
    if ((notice.type as string) !== 'attachment' || !isTaskNoticeEntry(notice) || notice.timestamp === undefined) return;
    const at = Date.parse(notice.timestamp);
    const current = result.indexOf(notice);
    // Only the first message after it in the record that is later than it decides: nothing moves unless one is.
    const target = result.findIndex((m, i) => i < current && late(m, at));
    if (target === -1) return;
    result = [...result.slice(0, target), notice, ...result.slice(target, current), ...result.slice(current + 1)];
  });
  return result;
}
