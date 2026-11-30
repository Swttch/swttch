import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { WorkflowTask } from '@/shared';
import type { ToolCall } from '../buildSegments';

// #673: the line over an agent call's detail that opens the agent's own run
// window. The shared state is stubbed; what is asked of it is the open call.
let tasks: Record<string, WorkflowTask> = {};
let provided = true;
const openRun = vi.fn();
vi.mock('@/contexts/WorkflowStateContext', () => ({
  useOptionalWorkflowState: () =>
    provided ? { getByToolUseId: (id: string) => tasks[id], tasks: Object.values(tasks), openRun } : null,
}));

// A row that names a session or an agent asks what is known of it, which needs the app's providers.
vi.mock('@/contexts/BacklinkedSessionsContext', async (importActual) => ({
  ...(await importActual<typeof import('@/contexts/BacklinkedSessionsContext')>()),
  useBacklinkedSession: () => undefined,
}));

import { AgentRunLink, TranscriptToolRun, useRunningAgentLive } from '../TranscriptToolRun';
import { renderHook } from '@testing-library/react';

function task(overrides: Partial<WorkflowTask> = {}): WorkflowTask {
  return { toolUseId: 'toolu_a', taskId: 'a1b2c3', name: 'agent', status: 'running', startedAt: 0, phases: [], agents: [], ...overrides };
}

function callOf(input: Record<string, unknown>): ToolCall {
  return { toolUse: { id: 'toolu_a', name: 'Agent', input }, message: {} } as unknown as ToolCall;
}

beforeEach(() => {
  tasks = {};
  provided = true;
  openRun.mockClear();
});

describe('AgentRunLink', () => {
  it('says the agent is running and opens its run window when clicked', () => {
    tasks = { toolu_a: task() };
    render(<AgentRunLink call={callOf({ description: 'Create directory' })} />);

    expect(screen.getByText('Create directory')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('agent-run-link'));

    expect(openRun).toHaveBeenCalledWith('toolu_a');
  });

  it('words a running agent and a finished one differently, with the description in both', () => {
    tasks = { toolu_a: task({ status: 'running' }) };
    const first = render(<AgentRunLink call={callOf({ description: 'Create directory' })} />);
    const running = screen.getByTestId('agent-run-link').textContent ?? '';
    first.unmount();

    tasks = { toolu_a: task({ status: 'completed' }) };
    render(<AgentRunLink call={callOf({ description: 'Create directory' })} />);
    const finished = screen.getByTestId('agent-run-link').textContent ?? '';

    expect(running).toContain('Create directory');
    expect(finished).toContain('Create directory');
    expect(finished).not.toBe(running);
  });

  it('moves the light across the words only while the agent is running', () => {
    tasks = { toolu_a: task({ status: 'running' }) };
    const first = render(<AgentRunLink call={callOf({ description: 'x' })} />);
    expect(first.container.querySelector('.transcript-shimmer')).not.toBeNull();
    first.unmount();

    tasks = { toolu_a: task({ status: 'completed' }) };
    const second = render(<AgentRunLink call={callOf({ description: 'x' })} />);
    expect(second.container.querySelector('.transcript-shimmer')).toBeNull();
  });

  it('falls back to the task description, then its name, when the call gave none', () => {
    tasks = { toolu_a: task({ description: 'from the task' }) };
    const { unmount } = render(<AgentRunLink call={callOf({})} />);
    expect(screen.getByText('from the task')).toBeInTheDocument();
    unmount();

    tasks = { toolu_a: task({ name: 'named' }) };
    render(<AgentRunLink call={callOf({ description: '   ' })} />);
    expect(screen.getByText('named')).toBeInTheDocument();
  });

  it('draws nothing when the app is not tracking this call', () => {
    render(<AgentRunLink call={callOf({ description: 'x' })} />);
    expect(screen.queryByTestId('agent-run-link')).not.toBeInTheDocument();
  });

  // A cancelled agent's result names no agent id, so a reload rebuilds it with neither an id nor a file: there is
  // no transcript to open, and so no card.
  it('draws nothing for a task that has no agent id and no output file', () => {
    tasks = { toolu_a: task({ taskId: undefined, outputFile: undefined, status: 'failed' }) };
    render(<AgentRunLink call={callOf({ description: 'x' })} />);

    expect(screen.queryByTestId('agent-run-link')).not.toBeInTheDocument();
  });

  it('draws the card for a task that has an output file but no id, or an id but no file', () => {
    tasks = { toolu_a: task({ taskId: undefined, outputFile: '/tmp/tasks/a.output' }) };
    const first = render(<AgentRunLink call={callOf({ description: 'x' })} />);
    expect(screen.getByTestId('agent-run-link')).toBeInTheDocument();
    first.unmount();

    tasks = { toolu_a: task({ taskId: 'a1b2c3', outputFile: undefined }) };
    render(<AgentRunLink call={callOf({ description: 'x' })} />);
    expect(screen.getByTestId('agent-run-link')).toBeInTheDocument();
  });

  it('draws nothing where the window cannot be opened (no provider)', () => {
    provided = false;
    tasks = { toolu_a: task() };
    render(<AgentRunLink call={callOf({ description: 'x' })} />);
    expect(screen.queryByTestId('agent-run-link')).not.toBeInTheDocument();
  });
});

// A chat reloaded in the middle of an agent's run does not know its turn is running, so the line over the
// call has to say it from the task: the moving dots, the name in the light, the time so far.
describe('useRunningAgentLive', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000 + 21_000);
  });
  afterEach(() => vi.useRealTimers());

  it('says what a running agent task is doing and for how long, from the task alone', () => {
    tasks = { toolu_a: task({ status: 'running', startedAt: 1_000_000 }) };
    const { result } = renderHook(() => useRunningAgentLive([callOf({ description: 'Create directory' })]));

    expect(result.current?.label).toBe('Create directory');
    expect(result.current?.elapsed).toMatch(/21/);
  });

  it('says what a running workflow is doing too, by its own name, for how long, as it does for an agent', () => {
    tasks = { toolu_a: task({ status: 'running', startedAt: 1_000_000, name: 'many-steps' }) };
    const workflowCall = { toolUse: { id: 'toolu_a', name: 'Workflow', input: { script: 'export const meta = {}' } }, message: {} } as unknown as ToolCall;
    const { result } = renderHook(() => useRunningAgentLive([workflowCall]));

    expect(result.current?.label).toBe('many-steps');
    expect(result.current?.elapsed).toMatch(/21/);
  });

  it('says nothing for a task that is not running', () => {
    tasks = { toolu_a: task({ status: 'completed', startedAt: 1_000_000 }) };
    const { result } = renderHook(() => useRunningAgentLive([callOf({ description: 'x' })]));
    expect(result.current).toBeUndefined();
  });

  it('says nothing for a call the app does not track, or where there is no provider', () => {
    const untracked = renderHook(() => useRunningAgentLive([callOf({ description: 'x' })]));
    expect(untracked.result.current).toBeUndefined();

    provided = false;
    tasks = { toolu_a: task({ status: 'running', startedAt: 1_000_000 }) };
    const none = renderHook(() => useRunningAgentLive([callOf({ description: 'x' })]));
    expect(none.result.current).toBeUndefined();
  });

  it('says nothing for a task whose start time is unknown, which would count from 1970', () => {
    tasks = { toolu_a: task({ status: 'running', startedAt: 0 }) };
    const { result } = renderHook(() => useRunningAgentLive([callOf({ description: 'x' })]));
    expect(result.current).toBeUndefined();
  });

  it('keeps counting as the clock moves', () => {
    tasks = { toolu_a: task({ status: 'running', startedAt: 1_000_000 }) };
    const { result } = renderHook(() => useRunningAgentLive([callOf({ description: 'x' })]));
    const first = result.current?.elapsed;

    act(() => { vi.advanceTimersByTime(5000); });

    expect(result.current?.elapsed).not.toBe(first);
  });
});

describe('a finished agent call', () => {
  const finishedCall = () =>
    ({ toolUse: { id: 'toolu_a', name: 'Agent', input: { description: 'final check' }, tool_result: { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_a', content: 'ok' }] } } }, message: {} }) as unknown as ToolCall;

  it('does not fold open: the name is the way into its run window', () => {
    tasks = { toolu_a: task({ status: 'completed' }) };
    const { container } = render(<TranscriptToolRun calls={[finishedCall()]} />);
    const row = container.querySelector('button[aria-expanded]') as HTMLElement;
    expect(row.querySelector('svg')).toBeNull();
    fireEvent.click(row);
    expect(row.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(screen.getByTestId('finished-run-link'));
    expect(openRun).toHaveBeenCalledWith('toolu_a');
  });

  it('says a stopped agent is still running, marked stopped, as the desktop app does', () => {
    tasks = { toolu_a: task({ status: 'stopped' }) };
    const { container } = render(<TranscriptToolRun calls={[finishedCall()]} />);
    const row = container.querySelector('button[aria-expanded]') as HTMLElement;
    expect(row.textContent).toBe('Running subagentfinal checkStopped');
  });
});

// #782: an agent woken again is a later run of the same task. The desktop app leaves the line that first started it
// as it finished; the message that woke it and the line under the chat speak of the later run.
describe('the first line of an agent that was woken again', () => {
  const firstCall = () =>
    ({ toolUse: { id: 'toolu_a', name: 'Agent', input: { description: 'final check' }, tool_result: { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_a', content: 'ok' }] } } }, message: {} }) as unknown as ToolCall;

  it.each(['running', 'failed', 'stopped'] as const)('stays finished while the later run is %s', (status) => {
    tasks = { toolu_a: task({ status, startedAt: 1000, runStartedAt: 99_000 }) };
    const { container } = render(<TranscriptToolRun calls={[firstCall()]} />);
    const row = container.querySelector('button[aria-expanded]') as HTMLElement;

    expect(row.textContent).toBe('Ran subagentfinal check');
    expect(container.querySelector('.transcript-shimmer')).toBeNull();
    // The name is still the way into the run window.
    fireEvent.click(screen.getByTestId('finished-run-link'));
    expect(openRun).toHaveBeenCalledWith('toolu_a');
  });

  it('is not the live line of the run', () => {
    tasks = { toolu_a: task({ status: 'running', startedAt: 1000, runStartedAt: 99_000 }) };
    const { result } = renderHook(() => useRunningAgentLive([firstCall()]));
    expect(result.current).toBeUndefined();
  });

  it('says the agent ran on the way into its run window', () => {
    tasks = { toolu_a: task({ status: 'running', startedAt: 1000, runStartedAt: 99_000 }) };
    render(<AgentRunLink call={firstCall()} />);
    expect(screen.getByTestId('agent-run-link').textContent).toBe('Ran subagentfinal check');
  });
});

// #782: a background agent's call is over as soon as it is launched, and the agent works on. As measured on the
// desktop app: one such agent is named on the line with no seconds and no working mark, several are counted.
describe('agents working behind a call that is over', () => {
  const launched = (id: string, description: string) =>
    ({ toolUse: { id, name: 'Agent', input: { description, run_in_background: true }, tool_result: { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'launched' }] } } }, message: {} }) as unknown as ToolCall;
  const running = (id: string) => task({ toolUseId: id, taskId: id, status: 'running', startedAt: 1000 });
  const line = (container: HTMLElement) => container.querySelector('button[aria-expanded]') as HTMLElement;

  it('is not drawn as the call the chat waits on', () => {
    tasks = { toolu_a: running('toolu_a') };
    const { result } = renderHook(() => useRunningAgentLive([launched('toolu_a', 'Long one')]));
    expect(result.current).toBeUndefined();
  });

  it('names the one agent on its own line, and opens to the way into its run window', () => {
    tasks = { toolu_a: running('toolu_a') };
    const { container } = render(<TranscriptToolRun calls={[launched('toolu_a', 'Long one')]} />);

    expect(line(container).textContent).toBe('Long one');
    expect(container.querySelector('.transcript-shimmer')).toBeNull();
    fireEvent.click(line(container));
    expect(screen.getByTestId('agent-run-link').textContent).toBe('Running subagentLong one');
  });

  it('names the one that still works over a group, and says what each line of it is', () => {
    tasks = { toolu_a: task({ status: 'completed' }), toolu_b: running('toolu_b') };
    const { container } = render(<TranscriptToolRun calls={[launched('toolu_a', 'Short one'), launched('toolu_b', 'Long one')]} />);

    expect(line(container).textContent).toBe('Long one');
    fireEvent.click(line(container));
    const rows = [...container.querySelectorAll('button[aria-expanded]')].slice(1).map((row) => row.textContent);
    expect(rows).toEqual(['Ran subagentShort one', 'Running subagentLong one']);
  });

  it('goes into the run window by the name on a line inside a group', () => {
    tasks = { toolu_a: running('toolu_a'), toolu_b: running('toolu_b') };
    const { container } = render(<TranscriptToolRun calls={[launched('toolu_a', 'Alpha'), launched('toolu_b', 'Beta')]} />);
    fireEvent.click(line(container));
    fireEvent.click(screen.getAllByTestId('finished-run-link')[1]);
    expect(openRun).toHaveBeenCalledWith('toolu_b');
  });

  it('counts them over a group when more than one works', () => {
    tasks = { toolu_a: running('toolu_a'), toolu_b: running('toolu_b') };
    const { container } = render(<TranscriptToolRun calls={[launched('toolu_a', 'Alpha'), launched('toolu_b', 'Beta')]} />);

    expect(line(container).textContent).toBe('Running 2 subagents');
    expect(container.querySelector('.transcript-shimmer')).toBeNull();
  });

  it('says they ran once none works', () => {
    tasks = { toolu_a: task({ status: 'completed' }), toolu_b: task({ toolUseId: 'toolu_b', status: 'completed' }) };
    const { container } = render(<TranscriptToolRun calls={[launched('toolu_a', 'Alpha'), launched('toolu_b', 'Beta')]} />);
    expect(line(container).textContent).toBe('Ran 2 subagents');
  });
});

describe('a workflow that was stopped', () => {
  const workflowCall = (summary?: string) =>
    ({
      toolUse: {
        id: 'toolu_a',
        name: 'Workflow',
        input: { script: "export const meta = { name: 'stop-flow' }" },
        tool_result: { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_a', content: 'started' }] } },
        workflowNotification: summary ? { summary } : undefined,
      },
      message: {},
    }) as unknown as ToolCall;

  it('opens to the CLI sentence about it, with a way to the background tasks', () => {
    tasks = { toolu_a: task({ status: 'stopped' }) };
    render(<TranscriptToolRun calls={[workflowCall('Task "x" was stopped by the user')]} />);
    expect(screen.getByTestId('end-note').textContent).toContain('Task "x" was stopped by the user');
  });

  it('has nothing to open to before that sentence has come', () => {
    tasks = { toolu_a: task({ status: 'stopped' }) };
    render(<TranscriptToolRun calls={[workflowCall()]} />);
    expect(screen.queryByTestId('end-note')).toBeNull();
  });
});

describe('the name of the agent a message went to', () => {
  const sendCall = () =>
    ({ toolUse: { id: 'toolu_send', name: 'SendMessage', input: { to: 'a1b2c3', message: 'hi', summary: 'say hi' }, tool_result: { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_send', content: 'ok' }] } } }, message: {} }) as unknown as ToolCall;

  // A button inside the row's own button is not valid HTML, and the console says so.
  it('opens the run without opening the row, and puts no button inside the row button', () => {
    tasks = { toolu_a: task({ taskType: 'local_agent', status: 'completed', description: 'final check' }) };
    const { container } = render(<TranscriptToolRun calls={[sendCall()]} />);
    const row = container.querySelector('button[aria-expanded]') as HTMLElement;
    expect(row.querySelector('button')).toBeNull();

    const name = screen.getByTestId('agent-message-target');
    fireEvent.click(name);
    expect(openRun).toHaveBeenCalledWith('toolu_a');
    expect(row.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens the run from the keyboard too', () => {
    tasks = { toolu_a: task({ taskType: 'local_agent', status: 'completed' }) };
    render(<TranscriptToolRun calls={[sendCall()]} />);
    fireEvent.keyDown(screen.getByTestId('agent-message-target'), { key: 'Enter' });
    expect(openRun).toHaveBeenCalledWith('toolu_a');
  });
});
