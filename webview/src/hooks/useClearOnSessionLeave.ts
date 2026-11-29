import { useEffect, useRef } from 'react';
import { useSessionContext } from '@/contexts/SessionContext';

/**
 * Call [clear] when the screen leaves a chat. A question waiting there belongs to that chat: left on screen it would be
 * answered from another one (#777). The backend sends it again when the chat is opened.
 *
 * A new chat getting its id is not leaving one: what it has just asked stays.
 */
export function useClearOnSessionLeave(clear: () => void): void {
  const { currentSessionId } = useSessionContext();
  const previousRef = useRef(currentSessionId);
  const clearRef = useRef(clear);
  clearRef.current = clear;

  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = currentSessionId;
    if (previous !== null && previous !== currentSessionId) clearRef.current();
  }, [currentSessionId]);
}
