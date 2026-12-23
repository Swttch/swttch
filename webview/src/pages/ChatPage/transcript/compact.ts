import { getTextContent, type LoadedMessageDto } from '../../../types';

/** What the CLI writes at the start of the summary it carries over a compaction. */
const SUMMARY_OPENING = 'This session is being continued from a previous conversation';

/** The entry that marks where a conversation was compacted. */
export function isCompactBoundary(message: LoadedMessageDto): boolean {
  return message.type === 'system' && message.subtype === 'compact_boundary';
}

/**
 * The summary the CLI hands the model in place of what it dropped. It is written for the model, not the reader: the
 * desktop app does not draw it, and draws the boundary before it instead.
 */
export function isCompactSummaryEntry(message: LoadedMessageDto): boolean {
  if (message.isCompactSummary) return true;
  return message.type === 'user' && !message.isMeta && getTextContent(message).trimStart().startsWith(SUMMARY_OPENING);
}

/**
 * What a notice says, or null when the entry is not one. A notice is either one the CLI raised about the session
 * itself ("Compacted using a summary written while you were away …"), or the `systemMessage` a hook returned for the
 * user, which the saved session keeps as a `hook_system_message` attachment (#808). The latter is worded as the
 * terminal and the live stream word it: "<hook name> says: <message>".
 */
export function cliNoticeText(message: LoadedMessageDto): string | null {
  if (message.type === 'system') {
    return message.subtype === 'informational' && message.content?.trim() ? message.content : null;
  }
  if ((message.type as string) !== 'attachment') return null;
  const attachment = (message as unknown as { attachment?: { type?: string; content?: unknown; hookName?: unknown } }).attachment;
  if (attachment?.type !== 'hook_system_message' || typeof attachment.content !== 'string' || !attachment.content.trim()) return null;
  return typeof attachment.hookName === 'string' ? `${attachment.hookName} says: ${attachment.content}` : attachment.content;
}

export function isCliNotice(message: LoadedMessageDto): boolean {
  return cliNoticeText(message) !== null;
}

/** The figure the divider shows: what the compaction saved, or what the conversation held before it. */
export interface CompactDividerFigure {
  kind: 'saved' | 'from';
  tokens: number;
}

/**
 * The desktop app's rule for the divider: "saved" when it knows both counts and the conversation shrank, otherwise
 * "from" the count before, and no figure without that count. A live compaction can arrive without the count after it.
 * The running total over every compaction (`cumulativeDroppedTokens`) is not shown.
 */
export function compactDividerFigure(message: LoadedMessageDto): CompactDividerFigure | undefined {
  const preTokens = message.compactMetadata?.preTokens;
  const postTokens = message.compactMetadata?.postTokens;
  if (typeof preTokens !== 'number') return undefined;
  if (typeof postTokens === 'number' && preTokens > postTokens) return { kind: 'saved', tokens: preTokens - postTokens };
  return preTokens > 0 ? { kind: 'from', tokens: preTokens } : undefined;
}

/** An entry that is nothing but what a command printed. */
const WHOLE_COMMAND_OUTPUT = /^<local-command-stdout>(?:(?!<\/local-command-stdout>)[\s\S])*<\/local-command-stdout>$/;

/** `/compact` as the CLI records it, or as the screen holds what was typed. */
const COMPACT_COMMAND = /<command-name>\/compact<\/command-name>|^\/compact(?:\s|$)/;

/** Whether a reply says or does anything. The screen opens an empty one for a turn before anything has arrived. */
function hasContent(message: LoadedMessageDto): boolean {
  const content = message.message?.content;
  return content !== undefined && content.length > 0;
}

/** Whether the output at `index` is what a compaction printed. */
function isCompactOutput(messages: LoadedMessageDto[], index: number): boolean {
  if (messages[index].type !== 'user') return false;
  if (!WHOLE_COMMAND_OUTPUT.test(getTextContent(messages[index]).trim())) return false;
  let compacted = false;
  for (let i = index - 1; i >= 0; i--) {
    const earlier = messages[i];
    if (isCompactBoundary(earlier)) {
      compacted = true;
      continue;
    }
    if (earlier.type === 'assistant' && hasContent(earlier)) return false;
    if (earlier.type !== 'user' || earlier.isMeta || isCompactSummaryEntry(earlier)) continue;
    const text = getTextContent(earlier).trim();
    if (text !== '') return COMPACT_COMMAND.test(text);
  }
  // The page starts after the command: the boundary alone says what printed this.
  return compacted;
}

/**
 * Leave out the line a successful `/compact` printed ("Compacted …"), as the desktop app does: the divider already
 * says the conversation was compacted. What a failed one wrote to stderr stays. Only what is drawn changes; the
 * record is not edited. A list with nothing to leave out comes back as the same array.
 */
export function hideCompactOutput(messages: LoadedMessageDto[]): LoadedMessageDto[] {
  const shown = messages.filter((_, index) => !isCompactOutput(messages, index));
  return shown.length === messages.length ? messages : shown;
}

/** The events a hook runs for, as a notice's wording begins ("Stop says: …", "PreToolUse:Bash says: …"). */
const HOOK_SAYS = /^(SessionStart|UserPromptSubmit|PreToolUse|PostToolUse|Stop|SubagentStart|SubagentStop|PreCompact|PostCompact|Notification|SessionEnd|PermissionRequest)(:\S+)? says: /;

/** How the CLI's notice about a prompt one of the user's hooks blocked begins; the hook's reason follows (#844). */
const HOOK_BLOCKED_PROMPT = 'UserPromptSubmit operation blocked by hook:';

/**
 * A notice that carries what one of the user's hooks said, saved or live. The classic chat draws these and no other
 * notice of the CLI (#808).
 */
export function isHookNotice(message: LoadedMessageDto): boolean {
  const text = cliNoticeText(message);
  return text !== null && ((message.type as string) === 'attachment' || HOOK_SAYS.test(text) || text.startsWith(HOOK_BLOCKED_PROMPT));
}
