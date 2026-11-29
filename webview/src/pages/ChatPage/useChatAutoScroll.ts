import { useCallback, useMemo, useRef } from 'react';
import type { LoadedMessageDto } from '../../types';
import { useAutoScroll, type UseAutoScroll } from '@/hooks/useAutoScroll';
import { useWheelScrollSpeed } from '@/hooks/useWheelScrollSpeed';
import { findNewestUserUuid } from './paging';

/**
 * The uuid of the send last made, which changes when a message is sent and not when one merely appears: the newest
 * pages of a long reply can hold no send at all, and the page of older messages that brings its send in is the reader
 * going back, not sending. Taken for a send, it switched the follow on and threw them to the bottom (#747).
 *
 * A send that was just made stands after the message that was last when we looked, or that message is not held any
 * more. An older page puts the send in front of it.
 */
function useSentUuid(messages: LoadedMessageDto[]): string | null {
  const sentRef = useRef<string | null>(null);
  const lastHeldRef = useRef<string | null>(null);
  // Repeating this for the same messages gives the same answer, which a render done twice relies on.
  return useMemo(() => {
    const newest = findNewestUserUuid(messages);
    if (newest !== null && newest !== sentRef.current) {
      const lastHeld = lastHeldRef.current;
      const lastHeldAt = lastHeld === null ? -1 : messages.findIndex(message => message.uuid === lastHeld);
      if (lastHeldAt < messages.findIndex(message => message.uuid === newest)) sentRef.current = newest;
    }
    lastHeldRef.current = findLastUuid(messages);
    return sentRef.current;
  }, [messages]);
}

function findLastUuid(messages: LoadedMessageDto[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const { uuid } = messages[i];
    if (uuid) return uuid;
  }
  return null;
}

export interface UseChatAutoScroll extends UseAutoScroll {
  /** The scroll handler's "remember where I am" part, exactly as it always ran. */
  rememberScrollPosition: () => void;
}

/**
 * The main chat's auto-scroll, wired the way the chat page always wired it.
 *
 * Kept in one place so the equivalence test can drive the exact wiring the page
 * uses: the remembered position is read under `claude-gui:scroll:<session id>`
 * whatever the id is (as the page always read it, `null` included), but only
 * written once there is a session id, and a send is detected from a new user
 * message appearing at the newest end (see `useSentUuid`; not "last array element
 * is user" — a non-streaming send also appends an assistant placeholder after it).
 */
export function useChatAutoScroll(
  currentSessionId: string | null,
  messages: LoadedMessageDto[],
  isStreaming: boolean,
): UseChatAutoScroll {
  const sentUuid = useSentUuid(messages);
  const autoScroll = useAutoScroll({
    resetKey: currentSessionId,
    storageKey: `claude-gui:scroll:${currentSessionId}`,
    hasContent: messages.length > 0,
    isStreaming,
    rearmKey: sentUuid,
  });

  const { handleScroll } = autoScroll;
  const rememberScrollPosition = useCallback(() => {
    if (currentSessionId) handleScroll();
  }, [currentSessionId, handleScroll]);

  // The "Scroll speed" setting: how far one wheel or trackpad movement scrolls the chat.
  useWheelScrollSpeed(autoScroll.scrollRef);

  return { ...autoScroll, rememberScrollPosition };
}
