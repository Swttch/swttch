import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { WorkflowTask } from '@/shared';

// #782: the line the desktop app puts under a chat whose turn is over while work still runs behind it.
let tasks: WorkflowTask[] = [];
let panelOpen = false;
let provided = true;
const openPanel = vi.fn();
const closePanel = vi.fn();
vi.mock('@/contexts/WorkflowStateContext', () => ({
  useOptionalWorkflowState: () => (provided ? { tasks, panelOpen, openPanel, closePanel } : null),
}));

import { TranscriptBackgroundWork } from '../TranscriptBackgroundWork';

function task(id: string, overrides: Partial<WorkflowTask> = {}): WorkflowTask {
  return { toolUseId: `toolu_${id}`, taskId: id, name: id, taskType: 'local_agent', status: 'running', startedAt: 1, phases: [], agents: [], ...overrides };
}

beforeEach(() => {
  tasks = [];
  panelOpen = false;
  provided = true;
  openPanel.mockClear();
  closePanel.mockClear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('TranscriptBackgroundWork', () => {
  it('says how many subagents are working', () => {
    tasks = [task('a'), task('b')];
    render(<TranscriptBackgroundWork />);
    expect(screen.getByRole('button').textContent).toBe('2 subagents working');
  });

  it('lists the other work after the subagents', () => {
    tasks = [task('a'), task('b', { taskType: 'local_bash' })];
    render(<TranscriptBackgroundWork />);
    expect(screen.getByRole('button').textContent).toBe('1 subagent working, 1 background command running');
  });

  it.each(['local_bash', 'local_workflow', undefined] as const)('draws nothing while only other work runs (%s)', (taskType) => {
    tasks = [task('a', { taskType })];
    render(<TranscriptBackgroundWork />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('opens the background tasks panel, and shuts it when it is open', () => {
    tasks = [task('a')];
    const view = render(<TranscriptBackgroundWork />);
    fireEvent.click(screen.getByRole('button'));
    expect(openPanel).toHaveBeenCalledTimes(1);

    panelOpen = true;
    view.rerender(<TranscriptBackgroundWork />);
    expect(screen.getByRole('button').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button'));
    expect(closePanel).toHaveBeenCalledTimes(1);
  });

  it('says for a moment how many finished, then leaves', () => {
    tasks = [task('a'), task('b')];
    const view = render(<TranscriptBackgroundWork />);
    tasks = [task('a', { status: 'completed' }), task('b', { status: 'completed' })];
    view.rerender(<TranscriptBackgroundWork />);
    expect(screen.getByRole('button').textContent).toBe('2 tasks finished');

    act(() => { vi.advanceTimersByTime(1499); });
    expect(screen.queryByRole('button')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('leaves at once when the subagents finish and a command still runs', () => {
    tasks = [task('a'), task('b', { taskType: 'local_bash' })];
    const view = render(<TranscriptBackgroundWork />);
    tasks = [task('a', { status: 'completed' }), task('b', { taskType: 'local_bash' })];
    view.rerender(<TranscriptBackgroundWork />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('counts only the subagents among what finished together', () => {
    tasks = [task('a'), task('b', { taskType: 'local_bash' })];
    const view = render(<TranscriptBackgroundWork />);
    tasks = [task('a', { status: 'completed' }), task('b', { taskType: 'local_bash', status: 'completed' })];
    view.rerender(<TranscriptBackgroundWork />);
    expect(screen.getByRole('button').textContent).toBe('1 task finished');
  });

  it('draws nothing for a chat whose work was over before it was shown', () => {
    tasks = [task('a', { status: 'completed' })];
    render(<TranscriptBackgroundWork />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('draws nothing where tasks are not tracked', () => {
    provided = false;
    tasks = [task('a')];
    render(<TranscriptBackgroundWork />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
