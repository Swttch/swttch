import type { WorkflowTask } from '@/shared';

/** What work other than subagents is, when it is all of one kind; "task" when it is mixed or not told. */
export type BackgroundKind = 'shell' | 'workflow' | 'task';

export interface BackgroundWork {
  subagents: number;
  others: number;
  othersKind: BackgroundKind;
}

const kindOf = (task: WorkflowTask): BackgroundKind =>
  task.taskType === 'local_bash' ? 'shell' : task.taskType === 'local_workflow' ? 'workflow' : 'task';

/** The agent that started this task, by its task id, as the CLI tells it when the task starts. */
const ownerIdOf = (task: WorkflowTask): string => {
  const owner = task.events?.task_started?.[0]?.['parent_task_id'];
  return typeof owner === 'string' ? owner : '';
};

/**
 * The work that runs behind the chat, counted as the desktop app counts it for the line under the chat (#782): every
 * running agent, and every agent that ended but still waits on work it started, is a working subagent; any other
 * running task counts on its own, unless the agent that started it is already counted.
 */
export function countBackgroundWork(tasks: readonly WorkflowTask[]): BackgroundWork {
  const agents = new Map(tasks.filter((t) => t.taskType === 'local_agent' && t.taskId).map((t) => [t.taskId as string, t]));
  const working = new Set<string>();
  const others: WorkflowTask[] = [];
  for (const task of tasks) {
    if (task.status !== 'running') continue;
    let owner = agents.get(ownerIdOf(task));
    if (task.taskType === 'local_agent') working.add(task.taskId ?? task.toolUseId);
    else if (owner?.status !== 'running' && owner?.status !== 'completed') others.push(task);
    while (owner?.status === 'completed' && !working.has(owner.taskId as string)) {
      working.add(owner.taskId as string);
      owner = agents.get(ownerIdOf(owner));
    }
  }
  const [first = 'task', ...rest] = others.map(kindOf);
  return { subagents: working.size, others: others.length, othersKind: rest.every((kind) => kind === first) ? first : 'task' };
}
