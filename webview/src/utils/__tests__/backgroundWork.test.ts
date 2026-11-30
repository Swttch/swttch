import { describe, it, expect } from 'vitest';
import type { WorkflowTask } from '@/shared';
import { countBackgroundWork } from '../backgroundWork';

function task(id: string, overrides: Partial<WorkflowTask> = {}): WorkflowTask {
  return { toolUseId: `toolu_${id}`, taskId: id, name: id, status: 'running', startedAt: 1, phases: [], agents: [], ...overrides };
}
const agent = (id: string, overrides: Partial<WorkflowTask> = {}) => task(id, { taskType: 'local_agent', ...overrides });
const bash = (id: string, overrides: Partial<WorkflowTask> = {}) => task(id, { taskType: 'local_bash', ...overrides });
const ownedBy = (owner: string) => ({ events: { task_started: [{ parent_task_id: owner }] } });

// The desktop app's own counting for the line under the chat (#782).
describe('countBackgroundWork', () => {
  it('counts the running agents as subagents', () => {
    expect(countBackgroundWork([agent('a'), agent('b'), agent('c', { status: 'completed' })])).toMatchObject({ subagents: 2, others: 0 });
  });

  it('names the kind of the other work when it is all of one kind', () => {
    expect(countBackgroundWork([bash('a'), bash('b')])).toEqual({ subagents: 0, others: 2, othersKind: 'shell' });
    expect(countBackgroundWork([task('w', { taskType: 'local_workflow' })])).toEqual({ subagents: 0, others: 1, othersKind: 'workflow' });
  });

  it('calls other work of several kinds, or of an unknown one, tasks', () => {
    expect(countBackgroundWork([bash('a'), task('w', { taskType: 'local_workflow' })]).othersKind).toBe('task');
    expect(countBackgroundWork([task('x')]).othersKind).toBe('task');
  });

  it('does not count a command a running agent owns on its own', () => {
    expect(countBackgroundWork([agent('a'), bash('b', ownedBy('a'))])).toMatchObject({ subagents: 1, others: 0 });
  });

  it('counts an agent that ended while its own command still runs as working', () => {
    expect(countBackgroundWork([agent('a', { status: 'completed' }), bash('b', ownedBy('a'))])).toMatchObject({ subagents: 1, others: 0 });
  });

  it('follows the ended agents up while each was waiting on the one under it', () => {
    const tasks = [agent('top', { status: 'completed' }), agent('mid', { status: 'completed', ...ownedBy('top') }), bash('b', ownedBy('mid'))];
    expect(countBackgroundWork(tasks)).toMatchObject({ subagents: 2, others: 0 });
  });

  it('counts a command left behind by a stopped agent as its own work', () => {
    expect(countBackgroundWork([agent('a', { status: 'stopped' }), bash('b', ownedBy('a'))])).toMatchObject({ subagents: 0, others: 1 });
  });

  it('counts nothing when nothing runs', () => {
    expect(countBackgroundWork([agent('a', { status: 'completed' }), bash('b', { status: 'failed' })])).toMatchObject({ subagents: 0, others: 0 });
  });
});
