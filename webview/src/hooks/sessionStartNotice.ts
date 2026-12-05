import { LoadedMessageDto } from '../types';
import { isUserSend } from '../pages/ChatPage/paging';

/**
 * The message a SessionStart hook has for the user, as the entry the saved session keeps it in, or null when the
 * event carries none (#808).
 *
 * The CLI announces the `systemMessage` of the other hooks as a `system/informational` event, but not this one: live,
 * it is only inside the raw output of the hook's `hook_response`.
 */
export function sessionStartNotice(event: Record<string, unknown>): Record<string, unknown> | null {
  if (event.subtype !== 'hook_response' || event.hook_event !== 'SessionStart') return null;
  const stdout = typeof event.stdout === 'string' ? event.stdout.trim() : '';
  // A hook may print megabytes of plain text for the model; only a JSON object that names the field is parsed.
  if (!stdout.startsWith('{') || !stdout.includes('"systemMessage"')) return null;
  let content: unknown;
  try {
    content = (JSON.parse(stdout) as { systemMessage?: unknown } | null)?.systemMessage;
  } catch {
    return null;
  }
  if (typeof content !== 'string' || !content.trim()) return null;
  return {
    type: 'attachment',
    uuid: typeof event.uuid === 'string' ? event.uuid : crypto.randomUUID(),
    attachment: { type: 'hook_system_message', content, hookName: event.hook_name, hookEvent: event.hook_event },
  };
}

/**
 * Add the notice where the saved session has it. A session starts because of a send that is already on the screen,
 * and the CLI records the hook ahead of that send, so the notice goes in front of it while nothing has answered it.
 * A hook that runs for `/clear` or a compaction belongs to what has just happened, so it goes at the end.
 */
export function placeSessionStartNotice(messages: LoadedMessageDto[], notice: Record<string, unknown>): LoadedMessageDto[] {
  if (messages.some((message) => message.uuid === notice.uuid)) return messages;
  const hookName = (notice.attachment as { hookName?: unknown }).hookName;
  let at = messages.length;
  if (hookName === 'SessionStart:startup' || hookName === 'SessionStart:resume') {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (isUserSend(message)) {
        at = i;
        break;
      }
      const content = message.message?.content;
      if (message.type === 'assistant' && content && content.length > 0) break;
    }
  }
  const timestamp = (messages[at] ?? messages[messages.length - 1])?.timestamp;
  const next = [...messages];
  next.splice(at, 0, { ...notice, timestamp } as unknown as LoadedMessageDto);
  return next;
}

/**
 * Add what a UserPromptSubmit hook said above the reply that has not started yet. The hook runs before the model
 * answers and the saved session records it there, but live the empty reply is already on the screen, so a notice
 * added at the end would end up under the answer until the session is opened again.
 */
export function placePromptSubmitNotice(messages: LoadedMessageDto[], notice: LoadedMessageDto): LoadedMessageDto[] {
  const last = messages[messages.length - 1];
  const unanswered = last?.type === 'assistant' && last.isStreaming && !last.message?.content?.length;
  const next = [...messages];
  next.splice(unanswered ? messages.length - 1 : messages.length, 0, notice);
  return next;
}

/**
 * The CLI also announces what a SessionStart hook said after a compaction, repeating the hook name on every line. The
 * message is already drawn from the hook's response, as the saved session keeps it, so the announcement is left out.
 */
export function repeatsSessionStartNotice(content: string): boolean {
  return content.startsWith('SessionStart:compact says: ');
}

/**
 * A hook that runs for a compaction answers before the CLI announces the boundary, but the saved session records it
 * after. Move what has just arrived (`early`, by uuid) behind the boundary. Notices of an earlier compaction are
 * already where they belong and stay there.
 */
export function moveCompactNoticesAfter(messages: LoadedMessageDto[], boundaryUuid: string, early: string[]): LoadedMessageDto[] {
  const boundary = messages.find((message) => message.uuid === boundaryUuid);
  const waiting = messages.filter((message) => message.uuid !== undefined && early.includes(message.uuid));
  if (!boundary || waiting.length === 0) return messages;
  const next = messages.filter((message) => !waiting.includes(message));
  const moved = waiting.map((message) => ({ ...message, timestamp: boundary.timestamp }));
  next.splice(next.indexOf(boundary) + 1, 0, ...moved);
  return next;
}
