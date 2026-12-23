import { describe, it, expect } from 'vitest';
import type { LoadedMessageDto } from '../../../../types';
import { compactDividerFigure, hideCompactOutput, cliNoticeText, isCliNotice, isHookNotice, isCompactBoundary, isCompactSummaryEntry } from '../compact';

const entry = (fields: Record<string, unknown>) => fields as unknown as LoadedMessageDto;

describe('compactDividerFigure: the figure the desktop app puts on the divider', () => {
  const boundary = (compactMetadata: Record<string, unknown>) =>
    entry({ type: 'system', subtype: 'compact_boundary', compactMetadata });

  it('is what this compaction saved, not the running total (the second compaction of a session)', () => {
    const second = boundary({ preTokens: 355503, postTokens: 27142, cumulativeDroppedTokens: 510016 });
    expect(compactDividerFigure(second)).toEqual({ kind: 'saved', tokens: 328361 });
  });

  // The live event of CLI 2.1.330 carried no after count on the desktop app, which then said "from N tokens".
  it('is what the conversation held before when the after count is missing', () => {
    expect(compactDividerFigure(boundary({ preTokens: 91926 }))).toEqual({ kind: 'from', tokens: 91926 });
  });

  it('is what the conversation held before when the compaction saved nothing', () => {
    expect(compactDividerFigure(boundary({ preTokens: 500, postTokens: 500 }))).toEqual({ kind: 'from', tokens: 500 });
  });

  it('is unknown without a before count', () => {
    expect(compactDividerFigure(boundary({ cumulativeDroppedTokens: 181655 }))).toBeUndefined();
    expect(compactDividerFigure(boundary({ preTokens: 0 }))).toBeUndefined();
    expect(compactDividerFigure(entry({ type: 'system', subtype: 'compact_boundary' }))).toBeUndefined();
  });
});

describe('hideCompactOutput: the line /compact prints is not drawn, as in the desktop app', () => {
  const user = (uuid: string, content: string, extra: Record<string, unknown> = {}) =>
    entry({ type: 'user', uuid, message: { role: 'user', content }, ...extra });
  const assistant = (uuid: string) => entry({ type: 'assistant', uuid, message: { role: 'assistant', content: 'ok' } });
  const boundary = entry({ type: 'system', subtype: 'compact_boundary', uuid: 'b' });
  const summary = user('s', 'This session is being continued from a previous conversation.', { isCompactSummary: true });
  const caveat = user('cv', '<local-command-caveat>Caveat</local-command-caveat>', { isMeta: true });
  const command = user('cm', '<command-name>/compact</command-name>\n<command-message>compact</command-message>');
  const output = user('o', '<local-command-stdout>Compacted PreCompact [hook] failed</local-command-stdout>');
  const ids = (list: LoadedMessageDto[]) => list.map((m) => m.uuid);

  it('drops it from a reopened session, whichever side of the divider the command stands', () => {
    expect(ids(hideCompactOutput([caveat, command, boundary, summary, output]))).toEqual(['cv', 'cm', 'b', 's']);
    expect(ids(hideCompactOutput([boundary, summary, caveat, command, output]))).toEqual(['b', 's', 'cv', 'cm']);
  });

  it('drops it live, where the command is the plain text that was typed', () => {
    expect(ids(hideCompactOutput([user('typed', '/compact'), boundary, summary, output]))).toEqual(['typed', 'b', 's']);
  });

  // What the screen held after a live /compact (CLI 2.1.332): an empty reply it opened for the turn, before the divider.
  it('drops it live past the empty reply the screen opened for the turn', () => {
    const placeholder = entry({ type: 'assistant', uuid: 'p', message: { role: 'assistant', content: [] } });
    const list = [user('typed', '/compact'), placeholder, boundary, summary, output];
    expect(ids(hideCompactOutput(list))).toEqual(['typed', 'p', 'b', 's']);
  });

  it('drops it when the page starts after the command', () => {
    expect(ids(hideCompactOutput([boundary, summary, output]))).toEqual(['b', 's']);
  });

  it('keeps what a failed compaction wrote to stderr', () => {
    const failed = user('e', '<local-command-stderr>Error: Compaction canceled.</local-command-stderr>');
    const list = [command, failed];
    expect(hideCompactOutput(list)).toBe(list);
  });

  it('keeps the output of another command run after a compaction', () => {
    const other = user('c2', '<command-name>/context</command-name>');
    const printed = user('o2', '<local-command-stdout>Context usage</local-command-stdout>');
    expect(ids(hideCompactOutput([command, boundary, summary, output, other, printed]))).toEqual(['cm', 'b', 's', 'c2', 'o2']);
  });

  it('keeps the output of a command once a reply has followed the compaction', () => {
    const printed = user('o2', '<local-command-stdout>Set model</local-command-stdout>');
    const list = [boundary, summary, assistant('a'), printed];
    expect(hideCompactOutput(list)).toBe(list);
  });

  it('keeps command output in a conversation that was never compacted', () => {
    const list = [user('c', '<command-name>/context</command-name>'), user('o3', '<local-command-stdout>x</local-command-stdout>')];
    expect(hideCompactOutput(list)).toBe(list);
  });
});

describe('what a compaction leaves in the record', () => {
  it('knows the boundary', () => {
    expect(isCompactBoundary(entry({ type: 'system', subtype: 'compact_boundary' }))).toBe(true);
    expect(isCompactBoundary(entry({ type: 'system', subtype: 'informational' }))).toBe(false);
  });

  it('knows the summary by its flag and by its opening words', () => {
    expect(isCompactSummaryEntry(entry({ type: 'user', isCompactSummary: true }))).toBe(true);
    const opening = 'This session is being continued from a previous conversation that ran out of context.';
    expect(isCompactSummaryEntry(entry({ type: 'user', message: { role: 'user', content: opening } }))).toBe(true);
    expect(isCompactSummaryEntry(entry({ type: 'user', message: { role: 'user', content: 'hello' } }))).toBe(false);
  });

  it('knows a notice by what it says', () => {
    expect(isCliNotice(entry({ type: 'system', subtype: 'informational', content: 'Compacted using a summary' }))).toBe(true);
    expect(isCliNotice(entry({ type: 'system', subtype: 'informational', content: '  ' }))).toBe(false);
  });

  it("tells a hook's notice from the CLI's own", () => {
    const live = (content: string) => entry({ type: 'system', subtype: 'informational', content });
    expect(isHookNotice(live('Stop says: done'))).toBe(true);
    expect(isHookNotice(live('PreToolUse:Bash says: careful'))).toBe(true);
    expect(isHookNotice(live('Compacted using a summary'))).toBe(false);
    expect(isHookNotice(entry({ type: 'attachment', attachment: { type: 'hook_system_message', hookName: 'Stop', content: 'x' } }))).toBe(true);
  });

  it("counts a prompt a hook blocked as the hook's notice", () => {
    const blocked = (reason: string) =>
      entry({ type: 'system', subtype: 'informational', content: `UserPromptSubmit operation blocked by hook:\n${reason}\n\nOriginal prompt: hi` });
    expect(isHookNotice(blocked('[python3 hook.py]: stderr text\n'))).toBe(true);
    expect(isHookNotice(blocked('block reason'))).toBe(true);
  });

  it("knows a hook's message in a saved session, worded as the terminal words it", () => {
    const saved = (attachment: Record<string, unknown>) => entry({ type: 'attachment', attachment } as never);
    const notice = saved({ type: 'hook_system_message', hookName: 'SessionStart:startup', content: 'two\nlines' });
    expect(isCliNotice(notice)).toBe(true);
    expect(cliNoticeText(notice)).toBe('SessionStart:startup says: two\nlines');
    expect(isCliNotice(saved({ type: 'hook_system_message', hookName: 'Stop', content: ' ' }))).toBe(false);
    expect(isCliNotice(saved({ type: 'hook_success', hookName: 'Stop', content: 'x' }))).toBe(false);
  });
});
