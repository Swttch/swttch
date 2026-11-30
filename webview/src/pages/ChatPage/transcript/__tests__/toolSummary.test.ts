import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import type { LoadedMessageDto } from '../../../../types';
import type { ToolCall } from '../buildSegments';
import { commandStandIn, groupIntoRows, groupLabel, groupLabelParts, hasFailed, isExpandable, rowLabel, sumLineStats, wasStopped, withoutMessagingToolLoad } from '../toolSummary';

// A translator that shows what it was asked for: the key's last part, then what it was given.
const t = ((key: string, options?: { count?: number; name?: string }) => {
  const short = key.split('.').pop();
  return options?.name ? `${short}:${options.name}` : options?.count !== undefined ? `${short}:${options.count}` : short;
}) as unknown as TFunction;

const message = { type: 'assistant', isStreaming: false } as unknown as LoadedMessageDto;

function call(id: string, name: string, input: Record<string, unknown> = {}, failed = false): ToolCall {
  const tool_result = failed
    ? ({ message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'boom' }] } } as unknown as LoadedMessageDto)
    : ({ message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } } as unknown as LoadedMessageDto);
  return { toolUse: { id, name, input, tool_result } as unknown as ToolCall['toolUse'], message };
}

/** The call, with the patch the CLI recorded for it in its result. */
function withPatch(c: ToolCall, lines: string[]): ToolCall {
  const result = c.toolUse.tool_result as unknown as Record<string, unknown>;
  result.toolUseResult = { structuredPatch: [{ oldStart: 1, newStart: 1, lines }] };
  return c;
}

describe('groupLabel', () => {
  it('counts files, not calls: one file edited three times is one file', () => {
    const calls = [call('1', 'Edit', { file_path: '/a/x.ts' }), call('2', 'Edit', { file_path: '/a/x.ts' }), call('3', 'Edit', { file_path: '/a/x.ts' })];
    expect(groupLabel(calls, t)).toBe('editedFiles:1');
  });

  it('counts several different files', () => {
    const calls = [call('1', 'Write', { file_path: '/a/x.ts' }), call('2', 'Write', { file_path: '/a/y.ts' })];
    expect(groupLabel(calls, t)).toBe('createdFiles:2');
  });

  it('writes reading and editing one file as one phrase', () => {
    const calls = [call('1', 'Bash'), call('2', 'Read', { file_path: '/a/x.ts' }), call('3', 'Edit', { file_path: '/a/x.ts' })];
    expect(groupLabel(calls, t)).toBe('ranCommands:1, readAndEditedFile:x.ts');
  });

  it('keeps reading and editing apart when they are about different files', () => {
    const calls = [call('1', 'Read', { file_path: '/a/x.ts' }), call('2', 'Edit', { file_path: '/a/y.ts' })];
    expect(groupLabel(calls, t)).toBe('readFile:x.ts, editedFiles:1');
  });

  it('adds how many calls failed', () => {
    const calls = [call('1', 'Bash'), call('2', 'Bash', {}, true)];
    expect(groupLabel(calls, t)).toBe('ranCommands:2 (failed:1)');
  });
});

describe('groupLabelParts', () => {
  it('writes the failed count as a phrase of its own after a line of several phrases', () => {
    const calls = [call('1', 'Bash'), call('2', 'Read', { file_path: '/a/x.ts' }), call('3', 'Read', { file_path: '/a/y.ts' }, true)];
    const parts = groupLabelParts(calls, t);
    expect(parts.tail).toBe('failed:1');
    expect(parts.tailIsParen).toBe(false);
    expect(groupLabel(calls, t)).toBe('ranCommands:1, readFiles:2, failed:1');
  });

  it('puts the failed count in parentheses after a line of one phrase', () => {
    const parts = groupLabelParts([call('1', 'Bash'), call('2', 'Bash', {}, true)], t);
    expect(parts).toMatchObject({ tail: '(failed:1)', tailIsParen: true });
  });

  it('hands the one file that was read over as its own piece, so it can be a link', () => {
    const parts = groupLabelParts([call('1', 'Bash'), call('2', 'Read', { file_path: '/a/x.ts' })], t);
    expect(parts.pieces[0]).toBe('ranCommands:1');
    expect(parts.pieces[1]).toMatchObject({ fileName: 'x.ts', path: '/a/x.ts' });
  });

  it('keeps other actions in the tail, outside what may be cut off', () => {
    const parts = groupLabelParts([call('1', 'Bash'), call('2', 'SomethingElse')], t);
    expect(parts.pieces).toEqual(['ranCommands:1']);
    expect(parts.tail).toBe('otherActions:1');
  });
});

describe('groupLabel for the browser pane', () => {
  const script = (id: string) => call(id, 'mcp__Claude_Browser__javascript_tool', { text: '1' });
  const computer = (id: string, action: string) => call(id, 'mcp__Claude_Browser__computer', { action });

  it('says what happened on the page, with how many times when it was more than once', () => {
    const calls = [script('1'), script('2'), computer('3', 'left_click'), computer('4', 'left_click'), computer('5', 'left_click'), computer('6', 'screenshot')];
    expect(groupLabel(calls, t)).toBe('times:2, times:3, capturedPage');
  });

  it('counts the browser calls it has no phrase for, and other tools, as other actions', () => {
    const calls = [call('1', 'mcp__Claude_Browser__read_page'), call('2', 'mcp__Claude_Browser__find'), call('3', 'mcp__something__else')];
    expect(groupLabel(calls, t)).toBe('otherActions:3');
  });

  it('names the browser tool for opening a page', () => {
    expect(groupLabel([call('1', 'mcp__Claude_Browser__navigate', { url: 'http://localhost' })], t)).toBe('pageOpened');
  });
});

describe('a click on the page', () => {
  const tAt = ((key: string, o?: { x?: string; y?: string }) => (key.endsWith('atPosition') ? `at ${o?.x}, ${o?.y}` : 'Clicked')) as unknown as TFunction;

  it('says where it was aimed and has nothing to open', () => {
    const click = call('1', 'mcp__Claude_Browser__computer', { action: 'left_click', coordinate: [190.4, 213] });
    expect(rowLabel(click, tAt).before).toBe('Clicked at 190, 213');
    expect(isExpandable(click)).toBe(false);
  });

  it('can be opened when the call names no point', () => {
    expect(isExpandable(call('1', 'mcp__Claude_Browser__computer', { action: 'left_click', ref: 'ref_1' }))).toBe(true);
  });
});

describe('groupIntoRows', () => {
  it('draws the edits of one file as one row, and keeps other calls as they are', () => {
    const a1 = call('1', 'Edit', { file_path: '/a/x.ts' });
    const b = call('2', 'Edit', { file_path: '/a/y.ts' });
    const a2 = call('3', 'Edit', { file_path: '/a/x.ts' });
    const w = call('4', 'Write', { file_path: '/a/x.ts' });
    const c1 = call('5', 'Bash');
    const c2 = call('6', 'Bash');
    expect(groupIntoRows([a1, b, a2, w, c1, c2])).toEqual([[a1, a2], [b], [w], [c1], [c2]]);
  });
});

describe('commandStandIn', () => {
  it('keeps the first plain words and marks that there is more', () => {
    expect(commandStandIn('cat >> notes.md <<EOF\nx\nEOF')).toBe('cat…');
    expect(commandStandIn('git commit -m "x"')).toBe('git commit…');
    expect(commandStandIn('git status')).toBe('git status');
    expect(commandStandIn('ls')).toBe('ls');
  });

  it('says nothing for a command that does not begin with a plain word', () => {
    expect(commandStandIn('/usr/bin/env x')).toBe('');
    expect(commandStandIn('')).toBe('');
  });

  it('names what a command begins with in its row, and a command with a description is that description', () => {
    const tWhat = ((key: string, o?: { what?: string }) => (o?.what ? `${key.split('.').pop()}:${o.what}` : key.split('.').pop())) as unknown as TFunction;
    // The command is drawn apart from the words that say it was run (the desktop app's "Ran" line has two colours).
    expect(rowLabel(call('1', 'Bash', { command: 'cat >> a.txt' }), tWhat)).toMatchObject({ before: 'ranCommandOf:', after: '', emphasis: 'cat…' });
    expect(rowLabel(call('2', 'Bash', { command: 'cat >> a.txt', description: 'Show a' }), tWhat).before).toBe('Show a');
  });
});

describe('rowLabel', () => {
  it('leaves a failed command at its running wording, as the desktop app does', () => {
    expect(rowLabel(call('1', 'Bash', {}, true), t).before).toBe('runningCommand');
    expect(rowLabel(call('2', 'Bash'), t).before).toBe('ranCommand');
  });

  // The desktop app draws a call that is over as "Ran subagent" and the agent's name after it, as it draws a read.
  it('says "ran agent" and the agent\'s description, then its type, after it, and the words alone for a call that names nothing', () => {
    expect(rowLabel(call('1', 'Agent', { description: 'Create directory', subagent_type: 'general-purpose' }), t)).toMatchObject({
      before: 'ranAgent',
      meta: 'Create directory',
    });
    expect(rowLabel(call('2', 'Agent', { subagent_type: 'general-purpose' }), t)).toMatchObject({ before: 'ranAgent', meta: 'general-purpose' });
    expect(rowLabel(call('3', 'Agent', {}), t).before).toBe('ranAgent');
    expect(rowLabel(call('3', 'Agent', {}), t).meta).toBeUndefined();
  });

  it('says "ran workflow" and the name its script gave itself after it, as it does for an agent', () => {
    const script = "export const meta = {\n  name: 'many-steps',\n  description: 'Tiny workflow',\n  phases: []\n}";
    expect(rowLabel(call('1', 'Workflow', { script }), t)).toMatchObject({ before: 'ranWorkflow', meta: 'many-steps' });
    expect(rowLabel(call('2', 'Workflow', {}), t).before).toBe('ranWorkflow');
    expect(rowLabel(call('2', 'Workflow', {}), t).meta).toBeUndefined();
  });

  it('puts the name of a file where it falls in the label, so it can be drawn as a link', () => {
    const label = rowLabel(call('1', 'Edit', { file_path: '/a/b/x.ts' }), ((_key: string, o?: { name?: string }) => `Edited ${o?.name}!`) as unknown as TFunction);
    expect(label).toEqual({ before: 'Edited ', fileName: 'x.ts', after: '!' });
  });
});

describe('sumLineStats', () => {
  it('adds the lines of every file change in the group', () => {
    const calls = [
      call('1', 'Write', { file_path: '/a/x.ts', content: 'a\nb\nc' }),
      withPatch(call('2', 'Edit', { file_path: '/a/y.ts', old_string: 'a\nb', new_string: 'a\nb\nc\nd' }), [' a', '-b', '+b2', '+c', '+d']),
      call('3', 'Bash'),
    ];
    // The line "a" is only context: the edit put in three lines and took out one.
    expect(sumLineStats(calls)).toEqual({ added: 6, removed: 1 });
  });
});

describe('a call the user stopped', () => {
  const STOPPED = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";

  function stopped(id: string, input: Record<string, unknown> = {}): ToolCall {
    const tool_result = { message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: STOPPED }] } } as unknown as LoadedMessageDto;
    return { toolUse: { id, name: 'Bash', input, tool_result } as unknown as ToolCall['toolUse'], message };
  }

  it('is stopped, not failed, though the CLI flags its result as an error', () => {
    const c = stopped('1', { command: 'ping -c 100 127.0.0.1' });
    expect(wasStopped(c)).toBe(true);
    expect(hasFailed(c)).toBe(false);
  });

  // #673: a call turned down in this app's own permission card carries this app's marker, not the CLI's wording.
  it('is stopped when it was turned down in this app\u2019s own card, with or without a reason', () => {
    for (const text of ['\u200BUser declined to run this tool.', '\u200BUser declined to run this tool. Asked Claude instead: use ls']) {
      const tool_result = { message: { content: [{ type: 'tool_result', tool_use_id: 'd', is_error: true, content: text }] } } as unknown as LoadedMessageDto;
      const c = { toolUse: { id: 'd', name: 'Bash', input: {}, tool_result } as unknown as ToolCall['toolUse'], message } as ToolCall;
      expect(wasStopped(c)).toBe(true);
      expect(hasFailed(c)).toBe(false);
    }
  });

  it('is told apart from a call that really failed', () => {
    const failed = call('2', 'Bash', {}, true);
    expect(wasStopped(failed)).toBe(false);
    expect(hasFailed(failed)).toBe(true);
  });

  it('reads as the running phrase on its line, as the desktop app draws it', () => {
    expect(rowLabel(stopped('3', { command: 'ping -c 100 127.0.0.1' }), t).before).toBe('runningCommandOf');
  });
});

describe('withoutMessagingToolLoad', () => {
  const load = (query: string) => call('l', 'ToolSearch', { query });

  it('leaves only the message of a run made of the load of the tool that sends it and that message', () => {
    const send = call('s', 'mcp__swttch_session_mgmt__send_message', { session_id: '3e4f8cef-43b9-42d7-84ec-5b1c4a22e7ab', message: 'hi' });
    expect(withoutMessagingToolLoad([load('select:mcp__swttch_session_mgmt__send_message'), send])).toEqual([send]);
  });

  it('does the same when the message is one the call received or one sent with SendMessage', () => {
    const sent = call('m', 'SendMessage', { to: 'someone', message: 'hi' });
    expect(withoutMessagingToolLoad([sent, load('select:SendMessage')])).toEqual([sent]);
  });

  it('keeps both calls when the load is for another tool', () => {
    const send = call('s', 'mcp__swttch_session_mgmt__send_message', { session_id: 'x', message: 'hi' });
    const calls = [load('select:EnterPlanMode'), send];
    expect(withoutMessagingToolLoad(calls)).toEqual(calls);
  });

  it('keeps a run of more than two calls whole', () => {
    const calls = [load('select:SendMessage'), call('m', 'SendMessage', { to: 'x', message: 'hi' }), call('l2', 'ListAgents')];
    expect(withoutMessagingToolLoad(calls)).toEqual(calls);
  });
});

describe('groupLabelParts naming the sessions', () => {
  const PARENT = '3e4f8cef-43b9-42d7-84ec-5b1c4a22e7ab';
  const titles = (c: ToolCall) => (c.toolUse.input?.session_id === PARENT || c.toolUse.input?.to === PARENT || c.toolUse.input?.from === PARENT ? 'Parent session' : undefined);
  const sent = call('s', 'mcp__swttch_session_mgmt__send_message', { session_id: PARENT, message: 'hi' });
  const received = call('r', 'PeerMessage', { from: PARENT, body: 'hello' });
  const other = call('b', 'Bash');

  it('names each session once, after the last phrase about sessions, with the id it is named by', () => {
    const parts = groupLabelParts([received, other, sent], t, titles);
    // The phrase for the received message carries no name: the one after it does, so the name is said once.
    expect(parts.pieces.some((piece) => typeof piece === 'object' && 'sessions' in piece)).toBe(true);
    const named = parts.pieces.filter((piece) => typeof piece === 'object' && 'sessions' in piece);
    expect(named).toHaveLength(1);
    expect(named[0]).toMatchObject({ sessions: [{ title: 'Parent session', id: PARENT }] });
  });

  it('writes the names into the one line a group is read as', () => {
    expect(groupLabel([other, sent], t, titles)).toMatch(/Parent session$/);
  });

  it('leaves a phrase as it is when the session has no name to give', () => {
    const parts = groupLabelParts([other, sent], t, () => undefined);
    expect(parts.pieces.every((piece) => typeof piece === 'string')).toBe(true);
  });
});

// A message to an agent is addressed by the agent's id, which means nothing to the reader.
describe('the line over a group of messages to agents', () => {
  const toAgent = call('s', 'SendMessage', { to: 'aace7ba23a4d10e25', message: 'hi' });
  const toMain = call('m', 'SendMessage', { to: 'main', message: '' });
  const nameOf = (to: string) => (to === 'aace7ba23a4d10e25' ? 'Back check' : undefined);

  it('names each agent, and keeps an address nothing is known by', () => {
    const parts = groupLabelParts([toAgent, toMain], t, undefined, nameOf);
    const named = parts.pieces.find((piece) => typeof piece === 'object' && 'sessions' in piece);

    expect(named).toMatchObject({ sessions: [{ title: 'Back check' }, { title: 'main' }] });
  });
});
