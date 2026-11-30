import { describe, it, expect } from 'vitest';
import { toInstance } from '@/dto/common';
import { LoadedMessageDto } from '@/types';
import type { WorkflowTask } from '@/shared';
import { placedByTime, withLiveTaskNotices } from '../liveTaskNotices';
import { taskNoticeOf, isTaskNoticeEntry } from '../transcript/taskNotice';

const task = (over: Partial<WorkflowTask> = {}): WorkflowTask =>
  ({ toolUseId: 'u1', name: 'final check', description: 'final check', taskType: 'local_agent', status: 'completed', startedAt: 1000, endedAt: 79000, phases: [], agents: [], ...over }) as WorkflowTask;

const msg = (uuid: string, timestamp: string) =>
  toInstance(LoadedMessageDto, { type: 'assistant', uuid, timestamp, message: { role: 'assistant', content: 'hi' } });

describe('withLiveTaskNotices', () => {
  it('adds the notice of a task whose end was seen, with how long it took', () => {
    const out = withLiveTaskNotices([msg('a', new Date(2000).toISOString())], [task()]);
    const added = out.find(isTaskNoticeEntry)!;
    expect(taskNoticeOf(added)).toMatchObject({ noun: 'agent', status: 'completed', detail: 'final check', durationMs: 78000, toolUseId: 'u1' });
  });

  it('places it before the first message that came after the end, and at the end when none did', () => {
    const early = msg('a', new Date(2000).toISOString());
    const late = msg('b', new Date(90000).toISOString());
    expect(withLiveTaskNotices([early, late], [task()]).map((m) => m.uuid)).toEqual(['a', 'live-task-notice-u1', 'b']);
    expect(withLiveTaskNotices([early], [task()]).map((m) => m.uuid)).toEqual(['a', 'live-task-notice-u1']);
  });

  it('adds nothing for a task read back already over, a running one, or one whose own notice is there', () => {
    const own = toInstance(LoadedMessageDto, {
      type: 'user',
      uuid: 'n',
      origin: { kind: 'task-notification' },
      message: { role: 'user', content: '<task-notification>\n<tool-use-id>u1</tool-use-id>\n<status>completed</status>\n<summary>Agent "final check" finished</summary>\n</task-notification>' },
    });
    const messages = [msg('a', new Date(2000).toISOString())];
    expect(withLiveTaskNotices(messages, [])).toBe(messages);
    expect(withLiveTaskNotices(messages, [task({ status: 'running' })])).toBe(messages);
    expect(withLiveTaskNotices([own], [task()])).toEqual([own]);
  });

  it('says a failure and a stop as the line does', () => {
    const failed = withLiveTaskNotices([], [task({ status: 'failed', taskType: 'local_bash', description: 'failing job' })]);
    expect(taskNoticeOf(failed[0])).toMatchObject({ noun: 'command', status: 'failed', detail: 'failing job' });
  });
});

describe('a task the CLI ran in the foreground', () => {
  const started = (backgrounded: boolean) => ({ subtype: 'task_started', is_backgrounded: backgrounded });
  const messages = [msg('a', new Date(2000).toISOString())];

  // The CLI writes no notice for it, so a line drawn here would be gone after a reload, and it was never in the background.
  it('gets no notice', () => {
    const front = task({ events: { task_started: [started(false)] } });
    expect(withLiveTaskNotices(messages, [front])).toBe(messages);
  });

  it('gets one once it has been sent to the background', () => {
    const moved = task({ events: { task_started: [started(false)], task_updated: [{ patch: { is_backgrounded: true } }, { patch: { status: 'completed' } }] } });
    expect(withLiveTaskNotices(messages, [moved]).some(isTaskNoticeEntry)).toBe(true);
  });

  it('gets one for a later run of it in the background', () => {
    const resumed = task({ events: { task_started: [started(false), started(true)] } });
    expect(withLiveTaskNotices(messages, [resumed]).some(isTaskNoticeEntry)).toBe(true);
  });

  it('is not assumed of a task the CLI said nothing about', () => {
    const workflow = task({ taskType: 'local_workflow', events: { task_started: [{ subtype: 'task_started' }] } });
    expect(withLiveTaskNotices(messages, [workflow]).some(isTaskNoticeEntry)).toBe(true);
  });
});

describe('an agent that was resumed', () => {
  const background = { subtype: 'task_started', is_backgrounded: true };
  const first = task({ endedAt: 4000, events: { task_started: [background] } });
  const second = task({ endedAt: 9000, events: { task_started: [background, background] } });
  const before = msg('a', new Date(2000).toISOString());
  const between = msg('b', new Date(6000).toISOString());

  // As the record has it after a reload: one notice for each run that ended.
  it('keeps the notice of its first run and adds one for the next, each where it ended', () => {
    const out = withLiveTaskNotices([before, between], [first, second]);
    expect(out.map((m) => m.uuid)).toEqual(['a', 'live-task-notice-u1', 'b', 'live-task-notice-u1-2']);
  });

  it('adds only the runs whose notice is not among the messages', () => {
    const own = toInstance(LoadedMessageDto, {
      type: 'user',
      uuid: 'n',
      timestamp: new Date(4000).toISOString(),
      origin: { kind: 'task-notification' },
      message: { role: 'user', content: '<task-notification>\n<tool-use-id>u1</tool-use-id>\n<status>completed</status>\n<summary>Agent "final check" finished</summary>\n</task-notification>' },
    });
    const out = withLiveTaskNotices([before, own, between], [first, second]);
    expect(out.map((m) => m.uuid)).toEqual(['a', 'n', 'b', 'live-task-notice-u1-2']);
  });

  it('draws one for the background run only, when the first was in the foreground', () => {
    const front = task({ endedAt: 4000, events: { task_started: [{ is_backgrounded: false }] } });
    const resumed = task({ endedAt: 9000, events: { task_started: [{ is_backgrounded: false }, background] } });
    const out = withLiveTaskNotices([before], [front, resumed]);
    expect(out.filter(isTaskNoticeEntry).map((m) => m.uuid)).toEqual(['live-task-notice-u1-2']);
  });
});

// A resumed run is started, and later recorded, under the call that resumed the agent. After the CLI is started
// again the earlier notices are already in the record while the screen has heard of this one run only (#782).
describe('a run of an agent whose earlier runs are already recorded', () => {
  const recordedNotice = (uuid: string, callId: string) =>
    toInstance(LoadedMessageDto, {
      type: 'user',
      uuid,
      timestamp: new Date(3000).toISOString(),
      origin: { kind: 'task-notification' },
      message: { role: 'user', content: `<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>${callId}</tool-use-id>\n<status>completed</status>\n<summary>Agent "final check" finished</summary>\n</task-notification>` },
    });
  const earlier = [recordedNotice('n1', 'u1'), recordedNotice('n2', 'u2')];
  const startedBy = (callId: string) => ({ events: { task_started: [{ tool_use_id: callId, is_backgrounded: true }] } });
  const added = (out: LoadedMessageDto[]) => out.filter((m) => m.uuid?.startsWith('live-task-notice')).length;

  it.each([
    ['the row it was launched as', 'u1'],
    ['a row of its own', 'u3'],
  ])('gets its line, heard as %s', (_how, toolUseId) => {
    const run = task({ toolUseId, taskId: 'a1', ...startedBy('u3') });

    expect(added(withLiveTaskNotices(earlier, [run]))).toBe(1);
  });

  it('gets no second line once its own notice is recorded', () => {
    const run = task({ taskId: 'a1', ...startedBy('u3') });
    const messages = [...earlier, recordedNotice('n3', 'u3')];

    expect(withLiveTaskNotices(messages, [run])).toBe(messages);
  });
});

// After a reload the line is read from the CLI's recorded notice, so the live one says the same (#782).
describe('the words of a live notice', () => {
  const run = (status: 'completed' | 'failed', summary: string, over: Record<string, unknown> = {}) =>
    task({
      status,
      events: {
        task_started: [{ tool_use_id: 'u1', is_backgrounded: true }],
        task_notification: { tool_use_id: 'u1', status, summary },
      },
      ...over,
    });
  const said = (t: WorkflowTask) => taskNoticeOf(withLiveTaskNotices([], [t]).find(isTaskNoticeEntry)!)!;

  it('gives the reason a run failed', () => {
    expect(said(run('failed', 'Agent terminated early due to an API error: nope\n\nTry again.'))).toMatchObject({
      noun: 'agent', status: 'failed', detail: 'final check', reason: 'Agent terminated early due to an API error: nope',
    });
  });

  it("uses the CLI's own sentence when the event already carries one", () => {
    expect(said(run('failed', 'Background command "final check" failed with exit code 2', { taskType: 'local_bash' }))).toMatchObject({
      noun: 'command', detail: 'final check', reason: 'exit code 2',
    });
  });

  it('says an agent is waiting on its own background work, as the record does', () => {
    expect(said(run('completed', 'the report', { endedWithOwnWork: true }))).toMatchObject({
      noun: 'task', detail: 'Agent "final check" is waiting on its own background work',
    });
  });

  it('gives no reason when the stream said nothing about the failure', () => {
    expect(said(task({ status: 'failed' })).reason).toBeNull();
  });
});

describe('how long a run took, in its live notice', () => {
  const start = (id: string) => ({ tool_use_id: id, is_backgrounded: true });
  const told = (id: string, duration: number) => ({ tool_use_id: id, usage: { duration_ms: duration } });
  const took = (run: WorkflowTask) => taskNoticeOf(withLiveTaskNotices([], [run]).find(isTaskNoticeEntry)!)!.durationMs;

  // The CLI's recorded notice carries the same figure, and a resumed run's is its own, not counted from the launch.
  it("is the CLI's own figure for the run", () => {
    const resumed = task({ startedAt: 1000, endedAt: 79000, events: { task_started: [start('u1'), start('u2')], task_notification: told('u2', 1200) } });
    expect(took(resumed)).toBe(1200);
  });

  it('is measured from when a resumed run started, until the CLI says', () => {
    const resumed = task({ startedAt: 1000, runStartedAt: 70000, endedAt: 79000, events: { task_started: [start('u1'), start('u2')] } });
    expect(took(resumed)).toBe(9000);
  });

  it('is not the figure told for an earlier run', () => {
    const resumed = task({ startedAt: 1000, endedAt: 79000, events: { task_started: [start('u1'), start('u2')], task_notification: told('u1', 1200) } });
    expect(took(resumed)).toBe(78000);
  });
});

describe('a stopped task seen live', () => {
  it('is said as the CLI says it: an agent by its kind, anything else as a task', () => {
    const workflow = withLiveTaskNotices([], [task({ status: 'stopped', taskType: 'local_workflow', description: 'a flow' })]);
    expect(taskNoticeOf(workflow[0])).toMatchObject({ noun: 'task', status: 'stopped', detail: 'a flow' });
    const agent = withLiveTaskNotices([], [task({ status: 'stopped', taskType: 'local_agent', description: 'an agent' })]);
    expect(taskNoticeOf(agent[0])).toMatchObject({ noun: 'agent', status: 'stopped' });
  });
});

describe('placedByTime', () => {
  it('moves a notice written after a later message back to where its own time falls', () => {
    const before = msg('a', new Date(1000).toISOString());
    const send = msg('send', new Date(9000).toISOString());
    const notice = toInstance(LoadedMessageDto, {
      type: 'attachment',
      uuid: 'n',
      timestamp: new Date(5000).toISOString(),
      attachment: { type: 'queued_command', prompt: '<task-notification>\n<tool-use-id>u1</tool-use-id>\n<status>killed</status>\n<summary>Task "stop me" was stopped by the user</summary>\n</task-notification>' },
    });
    expect(placedByTime([before, send, notice]).map((m) => m.uuid)).toEqual(['a', 'n', 'send']);
    expect(placedByTime([before, notice, send]).map((m) => m.uuid)).toEqual(['a', 'n', 'send']);
    expect(taskNoticeOf(notice)).toMatchObject({ status: 'stopped', detail: 'stop me', noun: 'task' });
  });
});
