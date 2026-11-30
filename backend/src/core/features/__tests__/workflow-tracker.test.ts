import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// Finishing a workflow now writes its agents under os.homedir() so their names
// survive a reload. Point that at the same throwaway dir these tests already
// use, or the suite would leave files in the developer's real home.
let dir: string;
vi.mock('os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('os')>();
  return { ...actual, homedir: () => dir };
});

import { createWorkflowProjection, reconstructWorkflowTasks, WorkflowProgressTracker } from '../workflow-tracker';
import type { ConnectionManager } from '../../../ws/connection-manager';
import type { WorkflowTask } from '../../../shared';

let transcriptDir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'wf-test-'));
  transcriptDir = join(dir, 'subagents', 'workflows', 'wf_abc123-def');
  mkdirSync(transcriptDir, { recursive: true });

  // journal: agent a1 done (with topic), agent a2 still running
  const journal = [
    JSON.stringify({ type: 'started', key: 'k1', agentId: 'a1' }),
    JSON.stringify({ type: 'started', key: 'k2', agentId: 'a2' }),
    JSON.stringify({ type: 'result', key: 'k1', agentId: 'a1', result: { topic: 'океан', fact: '…' } }),
  ].join('\n');
  writeFileSync(join(transcriptDir, 'journal.jsonl'), journal);

  // agent a1 transcript: one assistant turn with usage + a tool_use, spanning 7s.
  // cache_read dominates real subagent turns (context reuse), so it must be counted.
  const a1 = [
    JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'go' } }),
    JSON.stringify({
      type: 'assistant',
      timestamp: '2026-01-01T00:00:07.000Z',
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 't', name: 'Bash', input: {} }],
        usage: { input_tokens: 15781, cache_creation_input_tokens: 18515, cache_read_input_tokens: 50000, output_tokens: 244 },
      },
    }),
  ].join('\n');
  writeFileSync(join(transcriptDir, 'agent-a1.jsonl'), a1);

  // agent a2 transcript: running, no usage yet
  writeFileSync(
    join(transcriptDir, 'agent-a2.jsonl'),
    JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: 'go' } }),
  );
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function messages() {
  const launched =
    `Workflow launched in background. Task ID: w1\n` +
    `Summary: demo\n` +
    `Transcript dir: ${transcriptDir}\n` +
    `Script file: ${transcriptDir}/script.js`;
  const notif = [
    '<task-notification>',
    '<task-id>w1</task-id>',
    '<tool-use-id>toolu_1</tool-use-id>',
    `<output-file>${dir}/tasks/w1.output</output-file>`,
    '<status>completed</status>',
    '<summary>Dynamic workflow "demo" completed</summary>',
    '<result>{"ok":true}</result>',
    '<usage><agent_count>2</agent_count><subagent_tokens>68760</subagent_tokens><tool_uses>1</tool_uses><duration_ms>7000</duration_ms></usage>',
    '</task-notification>',
  ].join('\n');

  return [
    {
      type: 'assistant',
      timestamp: '2026-01-01T00:00:00.000Z',
      message: {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_1',
            name: 'Workflow',
            input: { description: 'demo', script: "export const meta = { name: 'demo-flow', phases: [{ title: 'Phase 1' }] }" },
          },
        ],
      },
    },
    {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: launched }] },
    },
    { type: 'user', message: { role: 'user', content: notif } },
  ] as Array<Record<string, unknown>>;
}

describe('reconstructWorkflowTasks, as a newer CLI writes it', () => {
  it('names an agent and its phase from the journal and reads a notice that reached the CLI mid-turn', async () => {
    const named = join(dir, 'named', 'subagents', 'workflows', 'wf_named-111');
    mkdirSync(named, { recursive: true });
    writeFileSync(
      join(named, 'journal.jsonl'),
      [
        JSON.stringify({ type: 'launched' }),
        JSON.stringify({ type: 'started', key: 'k', agentId: 'agent1', label: 'counter', phase: 'Phase 1' }),
      ].join('\n'),
    );
    writeFileSync(join(named, 'agent-agent1.jsonl'), JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: 'go' } }));
    const launched = `Workflow launched in background. Task ID: w9\nSummary: demo\nTranscript dir: ${named}\nScript file: ${named}/script.js`;
    const prompt = [
      '<task-notification>',
      '<task-id>w9</task-id>',
      '<tool-use-id>toolu_9</tool-use-id>',
      '<status>killed</status>',
      '<summary>Task "demo" was stopped by the user</summary>',
      '</task-notification>',
    ].join('\n');
    const [t] = await reconstructWorkflowTasks([
      {
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_9', name: 'Workflow', input: { script: "export const meta = { name: 'demo', phases: [{ title: 'Phase 1' }] }" } }] },
      },
      { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_9', content: launched }] } },
      { type: 'attachment', timestamp: '2026-01-01T00:00:20.000Z', attachment: { type: 'queued_command', prompt } },
    ] as Array<Record<string, unknown>>);
    expect(t.status).toBe('stopped');
    expect(t.summary).toBe('Task "demo" was stopped by the user');
    expect(t.endedAt).toBe(Date.parse('2026-01-01T00:00:20.000Z'));
    expect(t.agents[0]).toMatchObject({ agentId: 'agent1', label: 'counter', phaseTitle: 'Phase 1' });
  });
});

describe('reconstructWorkflowTasks', () => {
  it('takes the time of the terminal <task-notification> for when the task ended, since no event survives to say it', async () => {
    const withTimes = messages().map((m, i) =>
      i === 2 ? { ...m, timestamp: '2026-01-01T00:00:30.000Z' } : m,
    );
    const [t] = await reconstructWorkflowTasks(withTimes);
    expect(t.startedAt).toBe(Date.parse('2026-01-01T00:00:00.000Z'));
    expect(t.endedAt).toBe(Date.parse('2026-01-01T00:00:30.000Z'));
  });

  it('leaves the end empty when the notification carries no time', async () => {
    const [t] = await reconstructWorkflowTasks(messages());
    expect(t.endedAt).toBeUndefined();
  });

  it('rebuilds a finished workflow with agents, phases, status and usage', async () => {
    const tasks = await reconstructWorkflowTasks(messages());
    expect(tasks).toHaveLength(1);
    const t = tasks[0];

    expect(t.toolUseId).toBe('toolu_1');
    expect(t.name).toBe('demo-flow');
    expect(t.taskId).toBe('w1');
    expect(t.workflowId).toBe('wf_abc123-def');
    expect(t.transcriptDir).toBe(transcriptDir);
    expect(t.status).toBe('completed');
    expect(t.summary).toContain('completed');
    expect(t.result).toBe('{"ok":true}');
    expect(t.phases).toEqual([{ title: 'Phase 1' }]);
    // The envelope's own tag names, not renamed on the way through.
    expect(t.usage).toMatchObject({ agent_count: 2, subagent_tokens: 68760, tool_uses: 1, duration_ms: 7000 });

    // agents aggregated from transcript files
    expect(t.agents).toHaveLength(2);
    const a1 = t.agents.find((a) => a.agentId === 'a1')!;
    expect(a1.state).toBe('done'); // the journal recorded a result for a1
    expect(a1.result).toEqual({ topic: 'океан', fact: '…' }); // carried through verbatim
    expect(a1.tokens).toBe(15781 + 18515 + 50000 + 244); // input + cache_creation + cache_read + output
    expect(a1.toolCalls).toBe(1);
    expect(a1.durationMs).toBe(7000);
    expect(a1.reconstructed).toBe(true);

    // Nothing on disk records the live fields, so a rebuilt agent must leave
    // them absent rather than invent stand-ins. `label` in particular used to
    // be filled with the result's `topic` or a slice of the id, which made a
    // guess indistinguishable from something the CLI actually said.
    expect(a1.label).toBeUndefined();
    expect(a1.model).toBeUndefined();
    expect(a1.promptPreview).toBeUndefined();

    // a2 has no journal result, so its state is simply unknown here. Settling
    // that against the workflow's own terminal status is the webview's call
    // (see agentDisplayStatus) — the backend does not overwrite it.
    const a2 = t.agents.find((a) => a.agentId === 'a2')!;
    expect(a2.state).toBeUndefined();
  });

  it('returns [] when there is no Workflow tool_use', async () => {
    const tasks = await reconstructWorkflowTasks([
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'hi' }] } },
    ]);
    expect(tasks).toEqual([]);
  });

  // A workflow whose transcript has no terminal <task-notification> (interrupted,
  // or its final event was lost). Without the live check it would be resurrected
  // as 'running' on every reload — the bug this guards against.
  function messagesWithoutNotification() {
    const launched = `Workflow launched in background. Task ID: w1\nTranscript dir: ${transcriptDir}`;
    return [
      {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'toolu_x', name: 'Workflow', input: { description: 'demo' } }],
        },
      },
      {
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_x', content: launched }] },
      },
    ] as Array<Record<string, unknown>>;
  }

  it('settles a notification-less workflow to stopped when it is not live', async () => {
    const tasks = await reconstructWorkflowTasks(messagesWithoutNotification(), () => false);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].status).toBe('stopped');
    // The workflow's own status settles, but the agents' `state` is the CLI's
    // field and stays exactly as the journal left it: a1 has a result, a2 has
    // none. Painting a2 as interrupted is display work the webview does from
    // this pair of facts, so the backend must not bake it in here.
    expect(tasks[0].agents.find((a) => a.agentId === 'a1')!.state).toBe('done');
    expect(tasks[0].agents.find((a) => a.agentId === 'a2')!.state).toBeUndefined();
  });

  it('leaves agent state untouched for a live workflow too', async () => {
    const tasks = await reconstructWorkflowTasks(messagesWithoutNotification(), () => true);
    expect(tasks[0].status).toBe('running');
    expect(tasks[0].agents.find((a) => a.agentId === 'a2')!.state).toBeUndefined();
  });

  it('keeps a notification-less workflow running when it is still live', async () => {
    const tasks = await reconstructWorkflowTasks(messagesWithoutNotification(), (id) => id === 'toolu_x');
    expect(tasks[0].status).toBe('running');
  });

  it('defaults a notification-less workflow to stopped when no live check is given', async () => {
    const tasks = await reconstructWorkflowTasks(messagesWithoutNotification());
    expect(tasks[0].status).toBe('stopped');
  });
});

describe('WorkflowProgressTracker stop handling', () => {
  /** Capture WORKFLOW_PROGRESS broadcasts into a flat list. */
  function makeTracker() {
    const broadcasts: WorkflowTask[] = [];
    const connections = {
      broadcastToSession: (_sessionId: string, _type: string, payload: Record<string, unknown>) => {
        broadcasts.push(JSON.parse(JSON.stringify(payload)) as WorkflowTask);
      },
    } as unknown as ConnectionManager;
    const tracker = WorkflowProgressTracker.create(connections);
    return { tracker, broadcasts, last: () => broadcasts[broadcasts.length - 1] };
  }

  const startedEvent = {
    type: 'system',
    subtype: 'task_started',
    tool_use_id: 'toolu_1',
    task_id: 'w1',
    workflow_name: 'demo-flow',
  };

  // The per-agent entry the CLI puts in `workflow_progress[]`, captured verbatim
  // from a real `claude -p --output-format stream-json` run. Every field here
  // has to reach the webview under this exact name: the backend is a courier,
  // not an editor (CLAUDE.md's original-data rule). It used to keep six of these
  // and drop the rest, which is why nothing could show which model ran an agent.
  const liveAgentEntry = {
    type: 'workflow_agent',
    index: 2,
    label: 'probe:agent-1',
    phaseIndex: 1,
    phaseTitle: 'Probe',
    agentId: 'aaff59243a072b430',
    model: 'claude-haiku-4-5-20251001',
    state: 'progress',
    startedAt: 1789038911212,
    queuedAt: 1789038911210,
    attempt: 1,
    promptPreview: 'Reply with exactly the number 1.',
    lastProgressAt: 1789038912162,
    tokens: 1234,
    toolCalls: 2,
  };

  it('carries every field of a live agent entry through to the webview', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', startedEvent);
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_progress',
      tool_use_id: 'toolu_1',
      workflow_progress: [liveAgentEntry],
    });

    expect(last().agents).toHaveLength(1);
    expect(last().agents[0]).toMatchObject(liveAgentEntry);
  });

  it('keeps a field an earlier delta established when a later one omits it', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', startedEvent);
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_progress',
      tool_use_id: 'toolu_1',
      workflow_progress: [liveAgentEntry],
    });
    // A later delta for the same slot reports only what changed. Merging is what
    // keeps `label`/`model`/`promptPreview` alive; without it the agent would
    // lose its name the moment it finished.
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_progress',
      tool_use_id: 'toolu_1',
      workflow_progress: [{ type: 'workflow_agent', index: 2, agentId: 'aaff59243a072b430', state: 'error', error: 'boom', durationMs: 950 }],
    });

    const agent = last().agents[0];
    expect(agent.label).toBe('probe:agent-1');
    expect(agent.model).toBe('claude-haiku-4-5-20251001');
    expect(agent.promptPreview).toBe('Reply with exactly the number 1.');
    expect(agent.state).toBe('error');
    expect(agent.error).toBe('boom');
    expect(agent.durationMs).toBe(950);
  });

  // The whole reason for snapshotting: the CLI reports an agent's label, model
  // and promptPreview only on the live stream and persists none of it, so
  // reopening a finished workflow used to show a column of raw ids. What we saw
  // while it streamed is written down at the end, and the reload path hands
  // back those same entries.
  it('replays the live agent entries after a reload instead of rebuilding ids', async () => {
    const { tracker } = makeTracker();
    tracker.handleEvent('s1', startedEvent);
    // The immediate tool_result is what tells the live task its transcript dir,
    // and its basename is the id the snapshot is filed under.
    tracker.handleEvent('s1', {
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'toolu_1',
            content: `Task ID: w1\nTranscript dir: ${transcriptDir}`,
          },
        ],
      },
    });
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_progress',
      tool_use_id: 'toolu_1',
      workflow_progress: [{ ...liveAgentEntry, agentId: 'a1' }],
    });
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_notification',
      tool_use_id: 'toolu_1',
      status: 'completed',
    });

    // Snapshot writes are fire-and-forget, so let the microtask queue drain.
    await new Promise((resolve) => setTimeout(resolve, 20));

    const [rebuilt] = await reconstructWorkflowTasks(messages());
    const a1 = rebuilt.agents.find((a) => a.agentId === 'a1')!;
    expect(a1.label).toBe('probe:agent-1');
    expect(a1.model).toBe('claude-haiku-4-5-20251001');
    expect(a1.promptPreview).toBe('Reply with exactly the number 1.');
    // It is the live entry, not a reconstruction, so it carries no such flag.
    expect(a1.reconstructed).toBeUndefined();
  });

  it('passes through a field this codebase has never heard of', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', startedEvent);
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_progress',
      tool_use_id: 'toolu_1',
      workflow_progress: [{ ...liveAgentEntry, somethingNewTheCliAdded: 'keep me' }],
    });

    expect(last().agents[0]['somethingNewTheCliAdded']).toBe('keep me');
  });

  it('settles a running workflow as stopped on interrupt (stopRunning) and broadcasts it', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', startedEvent);
    expect(last().status).toBe('running');

    tracker.stopRunning('s1');
    const t = last();
    expect(t.status).toBe('stopped');
    expect(t.endedAt).toBeGreaterThan(0);
    expect(t.usage?.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('does not overwrite a completed workflow when stopped afterwards', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', startedEvent);
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_notification',
      tool_use_id: 'toolu_1',
      status: 'completed',
    });
    expect(last().status).toBe('completed');

    tracker.stopRunning('s1');
    expect(last().status).toBe('completed');
  });

  it('only touches workflows of the targeted session', () => {
    const { tracker, broadcasts } = makeTracker();
    tracker.handleEvent('s1', startedEvent);
    tracker.handleEvent('s2', { ...startedEvent, tool_use_id: 'toolu_2' });

    tracker.stopRunning('s1');
    const s2 = broadcasts.filter((b) => b.toolUseId === 'toolu_2');
    expect(s2.every((b) => b.status === 'running')).toBe(true);
  });

  it('settles still-running workflows on process close (stopSession)', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', startedEvent);
    tracker.stopSession('s1');
    expect(last().status).toBe('stopped');
  });

  it('isRunning reflects live state and flips off once stopped', () => {
    const { tracker } = makeTracker();
    expect(tracker.isRunning('s1', 'toolu_1')).toBe(false); // unknown
    tracker.handleEvent('s1', startedEvent);
    expect(tracker.isRunning('s1', 'toolu_1')).toBe(true);
    expect(tracker.isRunning('s2', 'toolu_1')).toBe(false); // wrong session
    tracker.stopRunning('s1');
    expect(tracker.isRunning('s1', 'toolu_1')).toBe(false);
  });

  // issue #347: the agent-transcript modal needs transcriptDir while the
  // workflow is still running, not only after a reload. task_progress never
  // carries it — only the Workflow tool's immediate tool_result does, as an
  // ordinary type:'user' message rather than a task_* system event.
  it('picks up transcriptDir from the Workflow tool_result while the workflow is live', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', startedEvent);
    expect(last().transcriptDir).toBeUndefined();

    const launched =
      `Workflow launched in background. Task ID: w1\n` +
      `Transcript dir: /home/user/.claude/projects/p/s/subagents/workflows/wf_live123`;
    tracker.handleEvent('s1', {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: launched }] },
    });

    const t = last();
    expect(t.transcriptDir).toBe('/home/user/.claude/projects/p/s/subagents/workflows/wf_live123');
    expect(t.workflowId).toBe('wf_live123');
    expect(t.taskId).toBe('w1');
  });

  it('ignores a user tool_result for an unknown tool_use_id', () => {
    const { tracker, broadcasts } = makeTracker();
    tracker.handleEvent('s1', {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_unknown', content: 'Transcript dir: /x' }] },
    });
    expect(broadcasts).toHaveLength(0);
  });

  it('does not overwrite transcriptDir once set', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', startedEvent);
    const first = 'Workflow launched in background. Task ID: w1\nTranscript dir: /first';
    tracker.handleEvent('s1', {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: first }] },
    });
    expect(last().transcriptDir).toBe('/first');

    const second = 'Workflow launched in background. Task ID: w1\nTranscript dir: /second';
    tracker.handleEvent('s1', {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: second }] },
    });
    expect(last().transcriptDir).toBe('/first');
  });
});

// issue #347: a plain background Bash command (e.g. `run_in_background`) shares
// the same task_started/task_updated/task_notification event channel as a
// dynamic Workflow run, distinguished only by task_type. Before taskType was
// tracked, WorkflowProgressTracker treated every one of these as a workflow —
// naming it the placeholder "workflow" and later showing an empty "No agents
// yet." detail modal for something that was never a workflow to begin with.
describe('WorkflowProgressTracker local_bash background tasks', () => {
  function makeTracker() {
    const broadcasts: WorkflowTask[] = [];
    const connections = {
      broadcastToSession: (_sessionId: string, _type: string, payload: Record<string, unknown>) => {
        broadcasts.push(JSON.parse(JSON.stringify(payload)) as WorkflowTask);
      },
    } as unknown as ConnectionManager;
    const tracker = WorkflowProgressTracker.create(connections);
    return { tracker, broadcasts, last: () => broadcasts[broadcasts.length - 1] };
  }

  const bashStarted = {
    type: 'system',
    subtype: 'task_started',
    tool_use_id: 'toolu_bash1',
    task_id: 'b1vd4nw2o',
    description: '1초마다 카운트 출력하는 60초 백그라운드 작업',
    task_type: 'local_bash',
  };

  it('tags task_type and names the task from its description, not the "workflow" placeholder', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', bashStarted);
    const t = last();
    expect(t.taskType).toBe('local_bash');
    expect(t.name).toBe('1초마다 카운트 출력하는 60초 백그라운드 작업');
    expect(t.name).not.toBe('workflow');
    expect(t.agents).toEqual([]);
  });

  it('does not try to JSON-parse a local_bash output file as a workflow envelope', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', bashStarted);
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_notification',
      tool_use_id: 'toolu_bash1',
      task_id: 'b1vd4nw2o',
      status: 'completed',
      output_file: join(dir, 'does-not-exist-as-json.output'),
      summary: 'Background command "1초마다 카운트 출력하는 60초 백그라운드 작업" completed (exit code 0)',
    });
    const t = last();
    expect(t.status).toBe('completed');
    expect(t.outputFile).toBe(join(dir, 'does-not-exist-as-json.output'));
    // The plain-text log is read on demand by GET_BACKGROUND_TASK_OUTPUT, not
    // parsed here as JSON — result must stay unset, and the event's own
    // summary must survive (readOutputFile would silently return {} for a
    // non-JSON file and overwrite nothing, but must not run at all here).
    expect(t.result).toBeUndefined();
    expect(t.summary).toBe('Background command "1초마다 카운트 출력하는 60초 백그라운드 작업" completed (exit code 0)');
  });

  it('leaves taskType unset for an ordinary workflow event (backward compatible)', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_started',
      tool_use_id: 'toolu_wf1',
      task_id: 'w1',
      workflow_name: 'demo-flow',
      task_type: 'local_workflow',
    });
    expect(last().taskType).toBe('local_workflow');
  });

  it('picks up outputFile from a local_bash tool_result while the task is still running (before task_notification)', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', bashStarted);
    expect(last().outputFile).toBeUndefined();

    const toolResult =
      'Command running in background with ID: b0i10sn6r. Output is being written to: ' +
      '/private/tmp/claude-501/-private-tmp-ccg-demo/bf89560d/tasks/b0i10sn6r.output. ' +
      'You will be notified when it completes. To check interim output, use Read on that file path.';
    tracker.handleEvent('s1', {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_bash1', content: toolResult }] },
    });

    const t = last();
    expect(t.outputFile).toBe('/private/tmp/claude-501/-private-tmp-ccg-demo/bf89560d/tasks/b0i10sn6r.output');
    expect(t.taskId).toBe('b0i10sn6r');
    // A bash task's tool_result must never be mistaken for a Workflow's
    // "Transcript dir:" result — no transcriptDir/workflowId should appear.
    expect(t.transcriptDir).toBeUndefined();
    expect(t.workflowId).toBeUndefined();
  });

  // A backgrounded command whose owning CLI is killed never sends a terminal
  // task_notification, so the tracker kept its entry at `running` with nothing
  // to contradict it — four such tasks sat there for seven hours while their
  // logs already said `[killed]`. The log's closing line is the notice.
  describe('settling from the log the CLI closes', () => {
    function startedBashTaskWithLog(contents: string) {
      const dir = mkdtempSync(join(tmpdir(), 'wf-bash-'));
      const outputFile = join(dir, 'task.output');
      writeFileSync(outputFile, contents);

      const { tracker, last } = makeTracker();
      tracker.handleEvent('s1', bashStarted);
      tracker.handleEvent('s1', {
        type: 'user',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_bash1',
              content: `Command running in background with ID: b1. Output is being written to: ${outputFile}. more.`,
            },
          ],
        },
      });
      expect(last().status).toBe('running');
      return { tracker, last, outputFile, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
    }

    it('settles a killed task as stopped', () => {
      const { tracker, last, outputFile, cleanup } = startedBashTaskWithLog('\n[killed]\n');
      tracker.settleByOutputFile(outputFile);

      expect(last().status).toBe('stopped');
      expect(last().endedAt).toBeGreaterThan(0);
      cleanup();
    });

    it('settles a clean exit as completed and a non-zero one as failed', () => {
      const ok = startedBashTaskWithLog('hello\n[exited with code 0]\n');
      ok.tracker.settleByOutputFile(ok.outputFile);
      expect(ok.last().status).toBe('completed');
      ok.cleanup();

      const bad = startedBashTaskWithLog('boom\n[exited with code 2]\n');
      bad.tracker.settleByOutputFile(bad.outputFile);
      expect(bad.last().status).toBe('failed');
      bad.cleanup();
    });

    // A quiet command is not a finished one. `sleep`, or anything writing to a
    // file rather than stdout, leaves the log empty for its whole run.
    it('leaves a task running while its log carries no closing line', () => {
      const { tracker, last, outputFile, cleanup } = startedBashTaskWithLog('');
      tracker.settleByOutputFile(outputFile);
      expect(last().status).toBe('running');

      const partial = startedBashTaskWithLog('still working\n');
      partial.tracker.settleByOutputFile(partial.outputFile);
      expect(partial.last().status).toBe('running');

      cleanup();
      partial.cleanup();
    });

    it('does not reopen a task that already finished', () => {
      const { tracker, last, outputFile, cleanup } = startedBashTaskWithLog('\n[killed]\n');
      tracker.handleEvent('s1', {
        type: 'system',
        subtype: 'task_notification',
        tool_use_id: 'toolu_bash1',
        status: 'completed',
      });
      expect(last().status).toBe('completed');

      tracker.settleByOutputFile(outputFile);
      expect(last().status).toBe('completed');
      cleanup();
    });
  });

  it('does not overwrite outputFile once set from the immediate tool_result', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', bashStarted);
    const first = 'Command running in background with ID: b0i10sn6r. Output is being written to: /first.output. more text.';
    tracker.handleEvent('s1', {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_bash1', content: first }] },
    });
    expect(last().outputFile).toBe('/first.output');

    const second = 'Command running in background with ID: b0i10sn6r. Output is being written to: /second.output. more text.';
    tracker.handleEvent('s1', {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_bash1', content: second }] },
    });
    expect(last().outputFile).toBe('/first.output');
  });
});

// issue #383: a Cancel click resolves through the TaskStop reminder fallback
// (see useCancelBackgroundTask), which sometimes lands on a task_id the CLI
// itself has no record of — e.g. a backgrounded agent whose owning CLI
// session already exited. Without settling on this signal, no terminal
// task_notification is ever coming for such a task, and the panel is left
// ticking a 'running' card's token/duration counters forever.
describe('WorkflowProgressTracker "No task found" settling', () => {
  function makeTracker() {
    const broadcasts: WorkflowTask[] = [];
    const connections = {
      broadcastToSession: (_sessionId: string, _type: string, payload: Record<string, unknown>) => {
        broadcasts.push(JSON.parse(JSON.stringify(payload)) as WorkflowTask);
      },
    } as unknown as ConnectionManager;
    const tracker = WorkflowProgressTracker.create(connections);
    return { tracker, broadcasts, last: () => broadcasts[broadcasts.length - 1] };
  }

  const agentStarted = {
    type: 'system',
    subtype: 'task_started',
    tool_use_id: 'toolu_agent1',
    task_id: 'ac1d41ea660ea28e4',
    description: 'Investigate the repo',
    task_type: 'local_agent',
  };

  function taskStopErrorEvent(taskId: string) {
    return {
      type: 'user',
      message: {
        role: 'user',
        content: [{
          type: 'tool_result',
          tool_use_id: 'toolu_taskstop1',
          content: `<tool_use_error>No task found with ID: ${taskId}</tool_use_error>`,
        }],
      },
    };
  }

  it('settles a running task to stopped when the CLI reports it unknown', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', agentStarted);
    expect(last().status).toBe('running');

    tracker.handleEvent('s1', taskStopErrorEvent('ac1d41ea660ea28e4'));

    const t = last();
    expect(t.status).toBe('stopped');
    expect(t.endedAt).toBeGreaterThan(0);
  });

  it('does not settle a task in a different session', () => {
    const { tracker, broadcasts } = makeTracker();
    tracker.handleEvent('s1', agentStarted);
    tracker.handleEvent('s2', taskStopErrorEvent('ac1d41ea660ea28e4'));

    const s1Broadcasts = broadcasts.filter((b) => b.toolUseId === 'toolu_agent1');
    expect(s1Broadcasts.every((b) => b.status === 'running')).toBe(true);
  });

  it('does not overwrite an already-completed task', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', agentStarted);
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_notification',
      tool_use_id: 'toolu_agent1',
      task_id: 'ac1d41ea660ea28e4',
      status: 'completed',
    });
    expect(last().status).toBe('completed');

    tracker.handleEvent('s1', taskStopErrorEvent('ac1d41ea660ea28e4'));
    expect(last().status).toBe('completed');
  });

  it('ignores a "No task found" for a task_id nothing is tracking', () => {
    const { tracker, broadcasts } = makeTracker();
    tracker.handleEvent('s1', agentStarted);
    const before = broadcasts.length;

    tracker.handleEvent('s1', taskStopErrorEvent('some-other-id'));

    expect(broadcasts).toHaveLength(before);
  });
});

// Reload used to rebuild workflows and nothing else, because the scan matched
// only `name === 'Workflow'`. The live progress stream is never replayed, so a
// backgrounded Agent or Bash task that the reload skipped was gone from the
// panel for good: reopening a session showed only the tasks started after it
// was reopened.
describe('reconstructWorkflowTasks: backgrounded Agent and Bash tasks', () => {
  // The CLI's own wording, copied from a recorded session transcript rather
  // than paraphrased — these strings are the contract the parsers read.
  const agentLaunched = [
    'Async agent launched successfully. (This tool result is internal metadata — never quote or paste any part of it, including the agentId below, into a user-facing reply.)',
    "agentId: a40be17f1967a0861 (internal ID - do not mention to user. Use SendMessage with to: 'a40be17f1967a0861', summary: '<5-10 word recap>' to continue this agent.)",
    'The agent is working in the background. You will be notified automatically when it completes.',
    'output_file: /tmp/tasks/a40be17f1967a0861.output',
  ].join('\n');

  const bashLaunched =
    'Command running in background with ID: b27yhtv6i. Output is being written to: /tmp/tasks/b27yhtv6i.output. ';

  function toolUse(id: string, name: string, input: Record<string, unknown>) {
    return {
      type: 'assistant',
      timestamp: '2026-01-01T00:00:00.000Z',
      message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
    } as Record<string, unknown>;
  }

  function toolResult(id: string, content: string) {
    return {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
    } as Record<string, unknown>;
  }

  it('rebuilds a backgrounded Agent call, with the agentId the launch text states as its task id', async () => {
    const tasks = await reconstructWorkflowTasks([
      toolUse('toolu_a', 'Agent', {
        description: 'Describe webview utils dir',
        prompt: 'Read every .ts file…',
        subagent_type: 'general-purpose',
        run_in_background: true,
      }),
      toolResult('toolu_a', agentLaunched),
    ]);

    expect(tasks).toHaveLength(1);
    const t = tasks[0];
    expect(t.taskType).toBe('local_agent');
    // Named from `description`, the same field the live path names it from.
    expect(t.name).toBe('Describe webview utils dir');
    expect(t.taskId).toBe('a40be17f1967a0861');
    expect(t.outputFile).toBe('/tmp/tasks/a40be17f1967a0861.output');
    // One agent, not a workflow of many, and no script to declare phases.
    expect(t.agents).toEqual([]);
    expect(t.phases).toEqual([]);
  });

  it('rebuilds a backgrounded Bash call', async () => {
    const tasks = await reconstructWorkflowTasks([
      toolUse('toolu_b', 'Bash', { command: 'pnpm build', description: 'Build the bundle', run_in_background: true }),
      toolResult('toolu_b', bashLaunched),
    ]);

    expect(tasks).toHaveLength(1);
    const t = tasks[0];
    expect(t.taskType).toBe('local_bash');
    expect(t.name).toBe('Build the bundle');
    expect(t.taskId).toBe('b27yhtv6i');
    expect(t.outputFile).toBe('/tmp/tasks/b27yhtv6i.output');
  });

  // A command run inline never becomes a task: rebuilding one would put a row
  // in the panel for something that was never a background task at all.
  it('ignores Bash calls that were not backgrounded', async () => {
    const tasks = await reconstructWorkflowTasks([
      toolUse('toolu_d', 'Bash', { command: 'ls', description: 'list' }),
      toolUse('toolu_e', 'Bash', { command: 'ls', description: 'list', run_in_background: false }),
    ]);

    expect(tasks).toEqual([]);
  });

  // #673: a subagent run in the foreground is a task the live stream lists, so a
  // reload lists it too. Its first tool_result is its report, which says it ended.
  describe('a foreground Agent call', () => {
    const report = [
      'Done.',
      "agentId: a91aee75561e526f4 (use SendMessage with to: 'a91aee75561e526f4', summary: '<5-10 word recap>' to continue this agent)",
      '<usage>subagent_tokens: 83426',
      'tool_uses: 1',
      'duration_ms: 20652</usage>',
    ].join('\n');

    it('comes back finished, under the agentId its report states', async () => {
      const tasks = await reconstructWorkflowTasks([
        toolUse('toolu_f', 'Agent', { description: 'Create directory', prompt: 'do it', subagent_type: 'general-purpose' }),
        toolResult('toolu_f', report),
      ]);

      expect(tasks).toHaveLength(1);
      const t = tasks[0];
      expect(t.taskType).toBe('local_agent');
      expect(t.name).toBe('Create directory');
      expect(t.status).toBe('completed');
      expect(t.taskId).toBe('a91aee75561e526f4');
      // Resolved later from taskId (<runtime dir>/tasks/<taskId>.output), as for a resumed agent.
      expect(t.outputFile).toBeUndefined();
    });

    // The report is stored as a list of text blocks, not one string, and the
    // agent's id is a line of it.
    it('reads the agentId from a result stored as a list of text blocks', async () => {
      const listed = {
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_f', content: [{ type: 'text', text: report }] }] },
      } as Record<string, unknown>;
      const tasks = await reconstructWorkflowTasks([
        toolUse('toolu_f', 'Agent', { description: 'Create directory', prompt: 'do it' }),
        listed,
      ]);

      expect(tasks[0].taskId).toBe('a91aee75561e526f4');
      expect(tasks[0].status).toBe('completed');
    });

    it('comes back failed when its result is an error', async () => {
      const failed = toolResult('toolu_f', report);
      ((failed['message'] as { content: Array<Record<string, unknown>> }).content[0])['is_error'] = true;
      const tasks = await reconstructWorkflowTasks([
        toolUse('toolu_f', 'Agent', { description: 'Create directory', prompt: 'do it' }),
        failed,
      ]);

      expect(tasks[0].status).toBe('failed');
    });

    it('stays running while the CLI still has it, and is stopped when it never got a result', async () => {
      const live = await reconstructWorkflowTasks(
        [toolUse('toolu_f', 'Agent', { description: 'Create directory', prompt: 'do it' })],
        (id) => id === 'toolu_f',
      );
      expect(live[0].status).toBe('running');

      const gone = await reconstructWorkflowTasks([
        toolUse('toolu_g', 'Agent', { description: 'Create directory', prompt: 'do it' }),
      ]);
      expect(gone[0].status).toBe('stopped');
    });

    it('treats run_in_background: false the same as leaving it out', async () => {
      const tasks = await reconstructWorkflowTasks([
        toolUse('toolu_h', 'Agent', { description: 'x', prompt: 'y', run_in_background: false }),
        toolResult('toolu_h', report),
      ]);
      expect(tasks[0].status).toBe('completed');
    });
  });

  it('settles a rebuilt Agent task from its terminal notification', async () => {
    const notif = [
      '<task-notification>',
      '<task-id>a40be17f1967a0861</task-id>',
      '<tool-use-id>toolu_a</tool-use-id>',
      '<output-file>/tmp/tasks/a40be17f1967a0861.output</output-file>',
      '<status>completed</status>',
      '<summary>Agent "Describe webview utils dir" finished</summary>',
      '<usage><subagent_tokens>113355</subagent_tokens><tool_uses>31</tool_uses><duration_ms>132873</duration_ms></usage>',
      '</task-notification>',
    ].join('\n');

    const tasks = await reconstructWorkflowTasks([
      toolUse('toolu_a', 'Agent', { description: 'Describe webview utils dir', run_in_background: true }),
      toolResult('toolu_a', agentLaunched),
      { type: 'user', message: { role: 'user', content: notif } } as Record<string, unknown>,
    ]);

    expect(tasks[0].status).toBe('completed');
    expect(tasks[0].usage).toMatchObject({ subagent_tokens: 113355, tool_uses: 31, duration_ms: 132873 });
  });

  // Without a live tracker saying otherwise, a task with no terminal
  // notification was interrupted — it must not come back claiming to run.
  it('settles a rebuilt task with no notification to stopped unless it is live', async () => {
    const messages = [
      toolUse('toolu_a', 'Agent', { description: 'still going', run_in_background: true }),
      toolResult('toolu_a', agentLaunched),
    ];

    expect((await reconstructWorkflowTasks(messages))[0].status).toBe('stopped');
    expect((await reconstructWorkflowTasks(messages, (id) => id === 'toolu_a'))[0].status).toBe('running');
  });
});

// The tracker used to pick a few fields out of what the CLI sent, rename them,
// and drop the rest. That cost real information: the envelope's <note> — the
// CLI saying a finished agent can be resumed and will then notify again under
// the same task-id — reached nothing that could act on it.
describe('what the CLI reported, as it reported it', () => {
  function makeTracker() {
    const broadcasts: WorkflowTask[] = [];
    const connections = {
      broadcastToSession: (_sessionId: string, _type: string, payload: Record<string, unknown>) => {
        broadcasts.push(JSON.parse(JSON.stringify(payload)) as WorkflowTask);
      },
    } as unknown as ConnectionManager;
    const tracker = WorkflowProgressTracker.create(connections);
    return { tracker, broadcasts, last: () => broadcasts[broadcasts.length - 1] };
  }

  function agentNotification(extra: string[] = []) {
    return [
      '<task-notification>',
      '<task-id>a40be17f1967a0861</task-id>',
      '<tool-use-id>toolu_a</tool-use-id>',
      '<status>completed</status>',
      '<summary>Agent "x" finished</summary>',
      ...extra,
      '<usage><subagent_tokens>113355</subagent_tokens><tool_uses>31</tool_uses><duration_ms>132873</duration_ms></usage>',
      '</task-notification>',
    ].join('\n');
  }

  function rebuild(notif: string) {
    return reconstructWorkflowTasks([
      {
        type: 'assistant',
        timestamp: '2026-01-01T00:00:00.000Z',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'toolu_a', name: 'Agent', input: { description: 'x', run_in_background: true } }],
        },
      },
      { type: 'user', message: { role: 'user', content: notif } },
    ] as Array<Record<string, unknown>>);
  }

  it('keeps a tag the envelope carries that nothing reads yet', async () => {
    const note = 'A task-notification fires each time this agent stops. The user can send it another message and resume it.';
    const tasks = await rebuild(agentNotification([`<note>${note}</note>`]));

    expect(tasks[0].events?.task_notification?.['note']).toBe(note);
  });

  // Every tag of the envelope is kept, not a chosen few, and the text it was
  // parsed from is kept beside them.
  it('keeps every tag of the envelope, and the envelope itself', async () => {
    const notif = agentNotification();
    const tasks = await rebuild(notif);
    const kept = tasks[0].events?.task_notification as Record<string, unknown>;

    expect(kept['task-id']).toBe('a40be17f1967a0861');
    expect(kept['status']).toBe('completed');
    expect(kept['summary']).toBe('Agent "x" finished');
    expect(kept['raw']).toBe(notif);
  });

  // The live events and the persisted envelope name the same figure
  // differently. Both are kept as sent; neither is normalised into the other.
  it('keeps the envelope\'s token name, and the live event\'s own, each as sent', async () => {
    const rebuilt = await rebuild(agentNotification());
    expect(rebuilt[0].usage).toMatchObject({ subagent_tokens: 113355, tool_uses: 31, duration_ms: 132873 });
    expect(rebuilt[0].usage).not.toHaveProperty('total_tokens');

    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_started',
      tool_use_id: 'toolu_live',
      task_id: 'a1',
      task_type: 'local_agent',
      description: 'x',
    });
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_progress',
      tool_use_id: 'toolu_live',
      usage: { total_tokens: 121729, tool_uses: 2, duration_ms: 105449 },
    });

    expect(last().usage).toEqual({ total_tokens: 121729, tool_uses: 2, duration_ms: 105449 });
  });

  // An agent count we worked out from the agent list is not something the CLI
  // said, and mixing it into the CLI's own object made the two impossible to
  // tell apart. The webview counts the agents it was given instead.
  it('does not put our own agent count into the CLI\'s usage object', async () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_started',
      tool_use_id: 'toolu_live2',
      task_type: 'local_workflow',
      workflow_name: 'wf',
    });
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_progress',
      tool_use_id: 'toolu_live2',
      workflow_progress: [{ type: 'workflow_agent', index: 1, agentId: 'a1', label: 'one' }],
      usage: { total_tokens: 10, tool_uses: 1, duration_ms: 5 },
    });

    expect(last().agents).toHaveLength(1);
    expect(last().usage).not.toHaveProperty('agent_count');
    expect(last().usage).not.toHaveProperty('agentCount');
  });
});

// The CLI states whether a task was actually backgrounded, and we were not
// reading it. An ordinary inline Bash call emits task_started too, so every
// `ls` the model ran landed in the Background tasks panel and ticked the
// running badge on the way past — measured live: one `sleep 12 && echo hi`,
// run explicitly not in the background, took the panel from 6 rows to 7.
describe('only tasks the CLI says were backgrounded', () => {
  function makeTracker() {
    const broadcasts: WorkflowTask[] = [];
    const connections = {
      broadcastToSession: (_sessionId: string, _type: string, payload: Record<string, unknown>) => {
        broadcasts.push(JSON.parse(JSON.stringify(payload)) as WorkflowTask);
      },
    } as unknown as ConnectionManager;
    const tracker = WorkflowProgressTracker.create(connections);
    return { tracker, broadcasts, last: () => broadcasts[broadcasts.length - 1] };
  }

  // Verbatim shape of an inline Bash run, from a recorded stream.
  const inlineBash = {
    type: 'system',
    subtype: 'task_started',
    task_id: 'b8iwesz1c',
    owned_by_subagent: true,
    tool_use_id: 'toolu_inline',
    description: 'Sleep for 90 seconds',
    is_backgrounded: false,
    task_type: 'local_bash',
  };

  it('ignores a Bash call the CLI says was not backgrounded', () => {
    const { tracker, broadcasts } = makeTracker();
    tracker.handleEvent('s1', inlineBash);
    expect(broadcasts).toHaveLength(0);
  });

  it('still tracks a Bash call that was backgrounded', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', { ...inlineBash, tool_use_id: 'toolu_bg', is_backgrounded: true });
    expect(last().toolUseId).toBe('toolu_bg');
    expect(last().taskType).toBe('local_bash');
  });

  // #673: a subagent run in the foreground is still listed, because its run
  // window (opened from the panel row) is where what it does inside can be read.
  it('tracks a subagent the CLI says was not backgrounded', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_started',
      task_id: 'a1',
      tool_use_id: 'toolu_fg_agent',
      description: 'Bash permission repro',
      is_backgrounded: false,
      task_type: 'local_agent',
    });
    expect(last().toolUseId).toBe('toolu_fg_agent');
    expect(last().taskType).toBe('local_agent');
    expect(last().status).toBe('running');
  });

  // #673: a screen that attaches mid-run is handed the live task, which knows the
  // agent's id from task_started (a rebuild from the transcript cannot, before the
  // run ends).
  it('hands out a running subagent as the stream has it, and not once it has ended', () => {
    const { tracker } = makeTracker();
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_started',
      task_id: 'a1',
      tool_use_id: 'toolu_fg_agent',
      description: 'Bash permission repro',
      is_backgrounded: false,
      task_type: 'local_agent',
    });

    expect(tracker.liveTask('s1', 'toolu_fg_agent')?.taskId).toBe('a1');
    expect(tracker.liveTask('s1', 'toolu_other')).toBeUndefined();
    expect(tracker.liveTask('s2', 'toolu_fg_agent')).toBeUndefined();

    tracker.handleEvent('s1', { type: 'system', subtype: 'task_notification', tool_use_id: 'toolu_fg_agent', status: 'completed' });

    expect(tracker.liveTask('s1', 'toolu_fg_agent')).toBeUndefined();
  });

  it('hands out nothing for an inline command that was never reported', () => {
    const { tracker } = makeTracker();
    tracker.handleEvent('s1', inlineBash);
    expect(tracker.liveTask('s1', 'toolu_inline')).toBeUndefined();
  });

  // A workflow never carries the field, because it is always backgrounded.
  it('still tracks a workflow, which states no such field', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_started',
      tool_use_id: 'toolu_wf',
      task_type: 'local_workflow',
      workflow_name: 'demo',
    });
    expect(last().toolUseId).toBe('toolu_wf');
  });

  // Progress events build an entry on demand, so an inline task's progress
  // would otherwise put back the row task_started just declined to make.
  it('keeps ignoring it when later events arrive for the same task', () => {
    const { tracker, broadcasts } = makeTracker();
    tracker.handleEvent('s1', inlineBash);
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_progress',
      tool_use_id: 'toolu_inline',
      usage: { total_tokens: 10, tool_uses: 1, duration_ms: 5 },
    });
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_notification',
      tool_use_id: 'toolu_inline',
      status: 'completed',
    });

    expect(broadcasts).toHaveLength(0);
  });
});

// Nothing the CLI sends about a task is discarded on the way to the webview.
// The named fields on the task are conveniences read off these events; this is
// the record they were read from.
describe('the CLI events, kept whole', () => {
  function makeTracker() {
    const broadcasts: WorkflowTask[] = [];
    const connections = {
      broadcastToSession: (_sessionId: string, _type: string, payload: Record<string, unknown>) => {
        broadcasts.push(JSON.parse(JSON.stringify(payload)) as WorkflowTask);
      },
    } as unknown as ConnectionManager;
    const tracker = WorkflowProgressTracker.create(connections);
    return { tracker, broadcasts, last: () => broadcasts[broadcasts.length - 1] };
  }

  // Verbatim from a recorded stream. Half of these fields had no field of
  // their own on the task and were dropped where nothing could see them.
  const agentStarted = {
    type: 'system',
    subtype: 'task_started',
    task_id: 'aa68a75caf638ed39',
    tool_use_id: 'toolu_a',
    description: 'Sleep 90 then report',
    subagent_type: 'general-purpose',
    is_backgrounded: true,
    spawn_depth: 1,
    task_type: 'local_agent',
    prompt: 'sleep 90 using Bash, then reply done',
    uuid: '953e8ace-dfb2-4fa0-8b75-1e2c2be4a573',
    session_id: 's1',
  };

  it('keeps task_started whole, including fields no task field is named for', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', agentStarted);

    expect(last().events?.task_started).toEqual([agentStarted]);
    // The ones that used to be read and thrown away, or never read at all.
    const started = last().events?.task_started?.[0];
    expect(started?.['prompt']).toBe('sleep 90 using Bash, then reply done');
    expect(started?.['subagent_type']).toBe('general-purpose');
    expect(started?.['spawn_depth']).toBe(1);
  });

  it('keeps task_progress whole, including last_tool_name', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', agentStarted);
    const progress = {
      type: 'system',
      subtype: 'task_progress',
      tool_use_id: 'toolu_a',
      task_id: 'aa68a75caf638ed39',
      description: 'Sleep 90 then report',
      subagent_type: 'general-purpose',
      last_tool_name: 'Bash',
      summary: 'running sleep',
      usage: { total_tokens: 100, tool_uses: 1, duration_ms: 5 },
      session_id: 's1',
      uuid: 'u2',
    };
    tracker.handleEvent('s1', progress);

    expect(last().events?.task_progress).toEqual(progress);
    expect(last().events?.task_progress?.['last_tool_name']).toBe('Bash');
  });

  it('keeps the terminal notification whole', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', agentStarted);
    const notif = {
      type: 'system',
      subtype: 'task_notification',
      task_id: 'aa68a75caf638ed39',
      tool_use_id: 'toolu_a',
      status: 'completed',
      output_file: '/tmp/tasks/aa68a75caf638ed39.output',
      summary: 'done',
      usage: { total_tokens: 64217, tool_uses: 1, duration_ms: 110162 },
      session_id: 's1',
      uuid: 'u3',
    };
    tracker.handleEvent('s1', notif);

    expect(last().events?.task_notification).toEqual(notif);
  });
});

// task_updated is addressed by task_id alone — it carries no tool_use_id — so
// routing it through onProgress dropped it on the first line. 179 of them sat
// unread in one machine's logs, and two things were being reconstructed the
// hard way because of it.
describe('task_updated', () => {
  function makeTracker() {
    const broadcasts: WorkflowTask[] = [];
    const connections = {
      broadcastToSession: (_sessionId: string, _type: string, payload: Record<string, unknown>) => {
        broadcasts.push(JSON.parse(JSON.stringify(payload)) as WorkflowTask);
      },
    } as unknown as ConnectionManager;
    const tracker = WorkflowProgressTracker.create(connections);
    return { tracker, broadcasts, last: () => broadcasts[broadcasts.length - 1] };
  }

  const inlineBash = {
    type: 'system',
    subtype: 'task_started',
    task_id: 'byemn0kwq',
    tool_use_id: 'toolu_b',
    description: '프록시 존중 여부 대조 실측',
    is_backgrounded: false,
    task_type: 'local_bash',
  };

  function updated(patch: Record<string, unknown>) {
    return { type: 'system', subtype: 'task_updated', task_id: 'byemn0kwq', patch, uuid: 'u', session_id: 's1' };
  }

  // The real sequence from a recorded session: a command starts inline, the
  // user sends it to the background, and it is killed later. Judging only by
  // task_started, such a task would be hidden from the panel for good.
  it('reports a task that starts inline and is later sent to the background', () => {
    const { tracker, broadcasts, last } = makeTracker();

    tracker.handleEvent('s1', inlineBash);
    expect(broadcasts).toHaveLength(0);

    tracker.handleEvent('s1', updated({ is_backgrounded: true }));

    expect(broadcasts.length).toBeGreaterThan(0);
    expect(last().toolUseId).toBe('toolu_b');
    expect(last().description).toBe('프록시 존중 여부 대조 실측');
  });

  // The same fact the output log's `[killed]` line carries, except the CLI
  // states it outright and nobody has to read a file to find out.
  it('settles the task from the patch, mapping the CLI\'s own word for it', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', inlineBash);
    tracker.handleEvent('s1', updated({ is_backgrounded: true }));

    tracker.handleEvent('s1', updated({ status: 'killed', end_time: 1789059708585 }));

    expect(last().status).toBe('stopped');
    expect(last().endedAt).toBe(1789059708585);
  });

  it('carries completed and failed through under our own names for them', () => {
    for (const [cliStatus, ours] of [['completed', 'completed'], ['failed', 'failed']] as const) {
      const { tracker, last } = makeTracker();
      tracker.handleEvent('s1', { ...inlineBash, is_backgrounded: true });
      tracker.handleEvent('s1', updated({ status: cliStatus, end_time: 1 }));
      expect(last().status).toBe(ours);
    }
  });

  it('keeps every patch, in the order they arrived', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', inlineBash);
    tracker.handleEvent('s1', updated({ is_backgrounded: true }));
    tracker.handleEvent('s1', updated({ status: 'killed', end_time: 1789059708585 }));

    const kept = last().events?.task_updated ?? [];
    expect(kept).toHaveLength(2);
    expect(kept[0]['patch']).toEqual({ is_backgrounded: true });
    expect(kept[1]['patch']).toEqual({ status: 'killed', end_time: 1789059708585 });
  });

  it('ignores a patch for a task_id it is not tracking', () => {
    const { tracker, broadcasts } = makeTracker();
    tracker.handleEvent('s1', updated({ status: 'completed', end_time: 1 }));
    expect(broadcasts).toHaveLength(0);
  });
});

// Resuming an agent makes the CLI start it again under a NEW tool_use_id while
// keeping the SAME task_id — its own notification says so: "the same task-id
// may notify more than once". Keyed by tool_use_id alone, that became a second
// row for one agent, and the panel showed it sitting in "running" and
// "finished" at the same time.
describe('a resumed agent stays one task', () => {
  function makeTracker() {
    const broadcasts: WorkflowTask[] = [];
    const connections = {
      broadcastToSession: (_sessionId: string, _type: string, payload: Record<string, unknown>) => {
        broadcasts.push(JSON.parse(JSON.stringify(payload)) as WorkflowTask);
      },
    } as unknown as ConnectionManager;
    const tracker = WorkflowProgressTracker.create(connections);
    return {
      tracker,
      broadcasts,
      last: () => broadcasts[broadcasts.length - 1],
      rows: () => new Set(broadcasts.map((b) => b.toolUseId)),
    };
  }

  // Verbatim shapes from a recorded session.
  const launch = {
    type: 'system',
    subtype: 'task_started',
    task_id: 'a40be17f1967a0861',
    tool_use_id: 'toolu_launch',
    description: 'Describe webview utils dir',
    subagent_type: 'general-purpose',
    is_backgrounded: true,
    spawn_depth: 1,
    task_type: 'local_agent',
    prompt: 'Read every .ts file directly inside webview/src/utils…',
  };
  const finished = {
    type: 'system',
    subtype: 'task_notification',
    task_id: 'a40be17f1967a0861',
    tool_use_id: 'toolu_launch',
    status: 'completed',
    summary: 'Complete.',
  };
  // The resume: new tool_use_id, same task_id, and a prompt that is the message
  // which resumed it rather than the one it was launched with.
  const resume = {
    ...launch,
    tool_use_id: 'toolu_resume',
    prompt: 'Your final return value was just "Complete." — please output the paragraph.',
  };

  it('does not open a second row for the resumed agent', () => {
    const { tracker, rows } = makeTracker();
    tracker.handleEvent('s1', launch);
    tracker.handleEvent('s1', finished);
    tracker.handleEvent('s1', resume);

    expect(rows()).toEqual(new Set(['toolu_launch']));
  });

  it('puts the finished task back to running', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', launch);
    tracker.handleEvent('s1', finished);
    expect(last().status).toBe('completed');
    expect(last().endedAt).toBeDefined();

    tracker.handleEvent('s1', resume);

    expect(last().status).toBe('running');
    expect(last().endedAt).toBeUndefined();
  });

  // The run on screen is the resumed one, so its clock starts there; the row keeps the launch time (#782).
  it('notes when the resumed run started, which the launch has no need of', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000);
      const { tracker, last } = makeTracker();
      tracker.handleEvent('s1', launch);
      expect(last().runStartedAt).toBeUndefined();
      tracker.handleEvent('s1', finished);

      vi.setSystemTime(60_000);
      tracker.handleEvent('s1', resume);

      expect(last().runStartedAt).toBe(60_000);
      expect(last().startedAt).toBe(1_000);
    } finally {
      vi.useRealTimers();
    }
  });

  // A resume reports `description: "(resumed)"` and the resuming message as its
  // prompt. Writing those over the row would erase what it has been about.
  it('keeps the name and start time the launch gave it', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', launch);
    const startedAt = last().startedAt;

    tracker.handleEvent('s1', { ...resume, description: '(resumed)' });

    expect(last().name).toBe('Describe webview utils dir');
    expect(last().startedAt).toBe(startedAt);
  });

  it('keeps both task_started events, launch first', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', launch);
    tracker.handleEvent('s1', resume);

    const started = last().events?.task_started ?? [];
    expect(started).toHaveLength(2);
    expect(started[0]['prompt']).toBe('Read every .ts file directly inside webview/src/utils…');
    expect(started[1]['prompt']).toBe('Your final return value was just "Complete." — please output the paragraph.');
  });

  // Everything after a resume arrives under the new tool_use_id, so the
  // alias has to carry the later events back to the original row.
  it('follows later events sent under the new tool_use_id', () => {
    const { tracker, last, rows } = makeTracker();
    tracker.handleEvent('s1', launch);
    tracker.handleEvent('s1', resume);

    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_notification',
      task_id: 'a40be17f1967a0861',
      tool_use_id: 'toolu_resume',
      status: 'completed',
      summary: 'the paragraph',
      usage: { total_tokens: 200, tool_uses: 3, duration_ms: 900 },
    });

    expect(rows()).toEqual(new Set(['toolu_launch']));
    expect(last().status).toBe('completed');
    expect(last().summary).toBe('the paragraph');
    expect(last().usage).toMatchObject({ total_tokens: 200 });
  });

  // Two unrelated tasks must not be merged just because both are agents.
  it('leaves a genuinely different task alone', () => {
    const { tracker, rows } = makeTracker();
    tracker.handleEvent('s1', launch);
    tracker.handleEvent('s1', { ...launch, task_id: 'other', tool_use_id: 'toolu_other' });

    expect(rows()).toEqual(new Set(['toolu_launch', 'toolu_other']));
  });
});

// The CLI has two words for a task being stopped: a task_updated patch says
// `killed` where a task_notification says `stopped`. Only one of them is a
// WorkflowStatus, and casting the other through put "killed" on screen — seen
// live after clicking stop on a running agent.
describe('how a task ended, in our words', () => {
  function makeTracker() {
    const broadcasts: WorkflowTask[] = [];
    const connections = {
      broadcastToSession: (_sessionId: string, _type: string, payload: Record<string, unknown>) => {
        broadcasts.push(JSON.parse(JSON.stringify(payload)) as WorkflowTask);
      },
    } as unknown as ConnectionManager;
    const tracker = WorkflowProgressTracker.create(connections);
    return { tracker, last: () => broadcasts[broadcasts.length - 1] };
  }

  const started = {
    type: 'system',
    subtype: 'task_started',
    task_id: 'a1a483e3cd0af8bea',
    tool_use_id: 'toolu_1',
    description: 'Sleep 120 then reply done',
    is_backgrounded: true,
    task_type: 'local_agent',
  };

  it('calls a killed task stopped, whichever event says so', () => {
    for (const ending of [
      { subtype: 'task_updated', task_id: 'a1a483e3cd0af8bea', patch: { status: 'killed', end_time: 1 } },
      { subtype: 'task_notification', task_id: 'a1a483e3cd0af8bea', tool_use_id: 'toolu_1', status: 'stopped' },
    ]) {
      const { tracker, last } = makeTracker();
      tracker.handleEvent('s1', started);
      tracker.handleEvent('s1', { type: 'system', ...ending });
      expect(last().status).toBe('stopped');
    }
  });

  it('passes completed and failed through untouched', () => {
    for (const status of ['completed', 'failed'] as const) {
      const { tracker, last } = makeTracker();
      tracker.handleEvent('s1', started);
      tracker.handleEvent('s1', {
        type: 'system',
        subtype: 'task_notification',
        task_id: 'a1a483e3cd0af8bea',
        tool_use_id: 'toolu_1',
        status,
      });
      expect(last().status).toBe(status);
    }
  });

  // A word we have no meaning for must not become the status: it would be
  // painted with no colour and compared against by code that never expects it.
  it('falls back rather than letting an unknown word through', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', started);
    tracker.handleEvent('s1', {
      type: 'system',
      subtype: 'task_notification',
      task_id: 'a1a483e3cd0af8bea',
      tool_use_id: 'toolu_1',
      status: 'something-new',
    });

    expect(last().status).toBe('completed');
    // The word itself is not lost — it is on the event, kept whole.
    expect(last().events?.task_notification?.['status']).toBe('something-new');
  });
});

// Resuming an agent runs it again under the SendMessage call's id and notifies under that id, with the same task id.
// The live tracker folds that into the one task and shows the latest run's figures, so a reload has to as well (#782).
describe('reconstructWorkflowTasks: a resumed agent', () => {
  const at = (second: number) => `2026-01-01T00:00:${String(second).padStart(2, '0')}.000Z`;

  const call = (background: boolean) => ({
    type: 'assistant',
    timestamp: at(0),
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'toolu_a', name: 'Agent', input: { description: 'x', run_in_background: background } }],
    },
  });

  const answer = (text: string) => ({
    type: 'user',
    timestamp: at(1),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_a', content: text }] },
  });

  const notice = (toolUseId: string, second: number, summary: string, toolUses: number, durationMs: number) => ({
    type: 'user',
    timestamp: at(second),
    message: {
      role: 'user',
      content: [
        '<task-notification>',
        '<task-id>a1</task-id>',
        `<tool-use-id>${toolUseId}</tool-use-id>`,
        '<status>completed</status>',
        `<summary>${summary}</summary>`,
        `<usage><tool_uses>${toolUses}</tool_uses><duration_ms>${durationMs}</duration_ms></usage>`,
        '</task-notification>',
      ].join('\n'),
    },
  });

  const launched = answer('Async agent launched successfully.\nagentId: a1\noutput_file: /tmp/tasks/a1.output');

  it('shows the latest run, in the one task the agent was launched as', async () => {
    const tasks = await reconstructWorkflowTasks([
      call(true),
      launched,
      notice('toolu_a', 2, 'first', 1, 2000),
      notice('toolu_send', 9, 'second', 0, 1000),
    ]);

    expect(tasks).toHaveLength(1);
    expect(tasks[0].toolUseId).toBe('toolu_a');
    expect(tasks[0].usage).toEqual({ tool_uses: 0, duration_ms: 1000 });
    expect(tasks[0].summary).toBe('second');
    expect(tasks[0].startedAt).toBe(Date.parse(at(0)));
    expect(tasks[0].endedAt).toBe(Date.parse(at(9)));
  });

  // One notice can be written twice, when it is queued and when it is handed over.
  it('keeps when a resumed run ended if its notice is written again', async () => {
    const tasks = await reconstructWorkflowTasks([
      call(true),
      launched,
      notice('toolu_a', 2, 'first', 1, 2000),
      notice('toolu_send', 9, 'second', 0, 1000),
      notice('toolu_send', 20, 'second', 0, 1000),
    ]);

    expect(tasks[0].endedAt).toBe(Date.parse(at(9)));
  });

  it('takes the resumed run of an agent that first ran in the foreground', async () => {
    const tasks = await reconstructWorkflowTasks([
      call(false),
      answer('the report\nagentId: a1'),
      notice('toolu_send', 9, 'second', 0, 1000),
    ]);

    expect(tasks[0].usage).toEqual({ tool_uses: 0, duration_ms: 1000 });
    expect(tasks[0].endedAt).toBe(Date.parse(at(9)));
  });

  it('leaves a task alone when a notice names another task id', async () => {
    const other = notice('toolu_send', 9, 'other', 7, 7000);
    other.message.content = other.message.content.replace('<task-id>a1</task-id>', '<task-id>b2</task-id>');

    const tasks = await reconstructWorkflowTasks([call(true), launched, notice('toolu_a', 2, 'first', 1, 2000), other]);

    expect(tasks[0].summary).toBe('first');
    expect(tasks[0].endedAt).toBe(Date.parse(at(2)));
  });
});

// The CLI being closed, or this backend started again, drops what was tracked. An agent can still be resumed after
// either, and the run has to join the task it was launched as, or the panel lists the one agent twice (#782).
describe('a resumed agent the tracker had let go of', () => {
  function makeTracker() {
    const broadcasts: WorkflowTask[] = [];
    const connections = {
      broadcastToSession: (_sessionId: string, _type: string, payload: Record<string, unknown>) => {
        broadcasts.push(JSON.parse(JSON.stringify(payload)) as WorkflowTask);
      },
    } as unknown as ConnectionManager;
    const tracker = WorkflowProgressTracker.create(connections);
    return { tracker, broadcasts, last: () => broadcasts[broadcasts.length - 1] };
  }

  const started = (toolUseId: string, description: string) => ({
    type: 'system',
    subtype: 'task_started',
    tool_use_id: toolUseId,
    task_id: 'a1',
    task_type: 'local_agent',
    description,
  });

  const ended = (toolUseId: string) => ({
    type: 'system',
    subtype: 'task_notification',
    tool_use_id: toolUseId,
    task_id: 'a1',
    status: 'completed',
  });

  const rebuilt = (over: Partial<WorkflowTask> = {}): WorkflowTask => ({
    toolUseId: 'toolu_a',
    taskId: 'a1',
    taskType: 'local_agent',
    name: 'Twice check',
    description: 'Twice check',
    status: 'completed',
    startedAt: 5,
    endedAt: 9,
    outputFile: '/tmp/a1.output',
    phases: [],
    agents: [],
    ...over,
  });

  const expectOneTask = (broadcasts: WorkflowTask[]) =>
    expect([...new Set(broadcasts.map((task) => task.toolUseId))]).toEqual(['toolu_a']);

  it('joins the task it ran as before the CLI was closed', () => {
    const { tracker, broadcasts, last } = makeTracker();
    tracker.handleEvent('s1', started('toolu_a', 'Twice check'));
    tracker.handleEvent('s1', ended('toolu_a'));
    tracker.stopSession('s1');

    tracker.handleEvent('s1', started('toolu_send', '(resumed)'));

    expectOneTask(broadcasts);
    expect(last()).toMatchObject({ name: 'Twice check', status: 'running' });
    expect(last().endedAt).toBeUndefined();
    expect(last().events?.task_started).toHaveLength(2);
  });

  it('joins the task a session read back from its record names', () => {
    const { tracker, broadcasts, last } = makeTracker();
    tracker.rememberAgents('s1', [rebuilt()]);

    tracker.handleEvent('s1', started('toolu_send', '(resumed)'));

    expect(last()).toMatchObject({ name: 'Twice check', status: 'running', startedAt: 5, outputFile: '/tmp/a1.output' });
    expect(tracker.isRunning('s1', 'toolu_a')).toBe(true);
    expect(tracker.liveTask('s1', 'toolu_a')?.taskId).toBe('a1');

    tracker.handleEvent('s1', ended('toolu_send'));

    expectOneTask(broadcasts);
    expect(last().status).toBe('completed');
  });

  it('announces nothing for what it was only told to remember', () => {
    const { tracker, broadcasts } = makeTracker();

    tracker.rememberAgents('s1', [rebuilt()]);

    expect(broadcasts).toEqual([]);
    expect(tracker.hasRunning('s1')).toBe(false);
  });

  it('keeps what it heard over what a later read of the record says', () => {
    const { tracker, last } = makeTracker();
    tracker.handleEvent('s1', started('toolu_a', 'Twice check'));
    tracker.handleEvent('s1', ended('toolu_a'));
    tracker.stopSession('s1');
    tracker.rememberAgents('s1', [rebuilt()]);

    tracker.handleEvent('s1', started('toolu_send', '(resumed)'));

    expect(last().events?.task_started).toHaveLength(2);
  });

  it('does not reach into another session', () => {
    const { tracker, last } = makeTracker();
    tracker.rememberAgents('s1', [rebuilt()]);

    tracker.handleEvent('s2', started('toolu_send', 'Twice check'));

    expect(last().toolUseId).toBe('toolu_send');
  });
});

// A failed or stopped run's notice says neither how long it took nor what it used, so neither can be carried over from
// the run before it, and the span has to be measured from the call that resumed the agent (#782).
describe('reconstructWorkflowTasks: a resumed run that did not end well', () => {
  const at = (second: number) => `2026-01-01T00:00:${String(second).padStart(2, '0')}.000Z`;
  const assistant = (second: number, id: string, name: string, input: Record<string, unknown>) => ({
    type: 'assistant', timestamp: at(second), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
  });
  const answer = (second: number, id: string, content: unknown) => ({
    type: 'user', timestamp: at(second), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
  });
  const notice = (second: number, toolUseId: string, status: string, extra: string[] = []) => ({
    type: 'user', timestamp: at(second),
    message: { role: 'user', content: ['<task-notification>', '<task-id>a1</task-id>', `<tool-use-id>${toolUseId}</tool-use-id>`, `<status>${status}</status>`, '<summary>s</summary>', ...extra, '</task-notification>'].join('\n') },
  });
  const launched = [
    assistant(0, 'toolu_a', 'Agent', { description: 'x', run_in_background: true }),
    answer(1, 'toolu_a', 'Async agent launched successfully.\nagentId: a1\noutput_file: /tmp/a1.output'),
    notice(2, 'toolu_a', 'completed', ['<usage><subagent_tokens>10</subagent_tokens><tool_uses>1</tool_uses><duration_ms>2000</duration_ms></usage>']),
  ];
  const resumed = [
    assistant(40, 'toolu_send', 'SendMessage', { to: 'a1', message: 'again' }),
    answer(41, 'toolu_send', [{ type: 'text', text: '{"success":true,"message":"Resuming agent a1","resumedAgentId":"a1"}' }]),
  ];

  it.each(['failed', 'killed'])('measures a %s run from the call that resumed it, with no figures from the run before', async (status) => {
    const tasks = await reconstructWorkflowTasks([...launched, ...resumed, notice(47, 'toolu_send', status)]);

    expect(tasks[0].runStartedAt).toBe(Date.parse(at(40)));
    expect(tasks[0].endedAt).toBe(Date.parse(at(47)));
    expect(tasks[0].usage).toBeUndefined();
  });

  it('measures a completed resumed run from its call too', async () => {
    const tasks = await reconstructWorkflowTasks([...launched, ...resumed, notice(47, 'toolu_send', 'completed', ['<usage><duration_ms>6000</duration_ms></usage>'])]);

    expect(tasks[0].runStartedAt).toBe(Date.parse(at(40)));
    expect(tasks[0].usage).toEqual({ duration_ms: 6000 });
  });

  // The CLI was closed under it: nothing was ever told, and the run before it is not how this one ended.
  it('shows a resumed run nobody was told the end of as stopped', async () => {
    const tasks = await reconstructWorkflowTasks([...launched, ...resumed], () => false);

    expect(tasks[0].status).toBe('stopped');
    expect(tasks[0].runStartedAt).toBe(Date.parse(at(40)));
    expect(tasks[0].endedAt).toBeUndefined();
    expect(tasks[0].usage).toBeUndefined();
    expect(tasks[0].summary).toBeUndefined();
  });

  it('leaves an agent as it was when a message only waits in its queue', async () => {
    const queued = [
      assistant(40, 'toolu_send', 'SendMessage', { to: 'a1', message: 'later' }),
      answer(41, 'toolu_send', [{ type: 'text', text: '{"success":true,"message":"Message queued for delivery to a1"}' }]),
    ];

    const tasks = await reconstructWorkflowTasks([...launched, ...queued], () => false);

    expect(tasks[0].status).toBe('completed');
    expect(tasks[0].runStartedAt).toBeUndefined();
  });

  it('reads the same from the kept part of the transcript', async () => {
    const full = [...launched, ...resumed, notice(47, 'toolu_send', 'failed')];
    const projection = createWorkflowProjection();
    for (const entry of full) projection.add(entry);

    expect(await reconstructWorkflowTasks(projection.entriesFor(() => true))).toEqual(await reconstructWorkflowTasks(full));
  });
});

// The desktop app clears what the earlier run reported when an agent runs again.
describe('a resumed agent starts without the earlier run\'s figures', () => {
  it('drops the usage, summary and result of the run before', () => {
    const broadcasts: WorkflowTask[] = [];
    const tracker = WorkflowProgressTracker.create({
      broadcastToSession: (_s: string, _t: string, payload: Record<string, unknown>) => broadcasts.push(JSON.parse(JSON.stringify(payload)) as WorkflowTask),
    } as unknown as ConnectionManager);
    const started = (toolUseId: string) => ({ type: 'system', subtype: 'task_started', tool_use_id: toolUseId, task_id: 'a1', task_type: 'local_agent', description: 'x' });
    tracker.handleEvent('s1', started('toolu_a'));
    tracker.handleEvent('s1', { type: 'system', subtype: 'task_notification', tool_use_id: 'toolu_a', task_id: 'a1', status: 'completed', summary: 'first', usage: { total_tokens: 10, duration_ms: 2000 } });

    tracker.handleEvent('s1', started('toolu_send'));

    const running = broadcasts[broadcasts.length - 1];
    expect(running.status).toBe('running');
    expect(running.usage).toBeUndefined();
    expect(running.summary).toBeUndefined();
    expect(running.result).toBeUndefined();
  });
});

// A call the user refuses never starts a task, yet its tool_use alone left a row behind that a reload showed as
// running, with a stop button, for as long as the session lived (#782).
describe('a call that was refused before its task began', () => {
  const use = (id: string, name: string, input: Record<string, unknown>) => ({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
  });
  const refused = (id: string) => ({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'User declined to run this tool.' }] },
  });
  const command = use('toolu_cmd', 'Bash', { command: 'node tick.js', description: 'tick', run_in_background: true });
  const tracker = () => WorkflowProgressTracker.create({ broadcastToSession: vi.fn() } as unknown as ConnectionManager);

  it('is not running work, and is not handed to a screen that attaches', () => {
    const t = tracker();
    t.handleEvent('s1', command);
    t.handleEvent('s1', refused('toolu_cmd'));

    expect(t.liveTask('s1', 'toolu_cmd')).toBeUndefined();
    expect(t.isRunning('s1', 'toolu_cmd')).toBe(false);
    expect(t.hasRunning('s1')).toBe(false);
  });

  it('has no task to hand over while it waits for an answer', () => {
    const t = tracker();
    t.handleEvent('s1', command);

    expect(t.liveTask('s1', 'toolu_cmd')).toBeUndefined();
    expect(t.hasRunning('s1')).toBe(false);
  });

  it('is not rebuilt as a task from the record', async () => {
    const agent = use('toolu_agent', 'Agent', { description: 'work', run_in_background: true });
    const tasks = await reconstructWorkflowTasks([command, refused('toolu_cmd'), agent, refused('toolu_agent')]);

    expect(tasks).toEqual([]);
  });

  it('leaves a foreground agent whose report is an error as a failed one', async () => {
    const agent = use('toolu_fg', 'Agent', { description: 'work', run_in_background: false });
    const tasks = await reconstructWorkflowTasks([agent, refused('toolu_fg')]);

    expect(tasks.map((task) => task.status)).toEqual(['failed']);
  });
});
