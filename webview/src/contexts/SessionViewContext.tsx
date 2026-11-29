import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBridgeContext } from './BridgeContext';
import { useSessionContext } from './SessionContext';
import { useWorkingDirOrNull } from './WorkingDirContext';
import { setPendingTranscriptView } from '@/utils/pendingTranscriptView';
import { MessageType, isTranscriptViewChoice, type TranscriptViewChoice } from '@/shared';

interface SessionViewContextValue {
  /** The view the session on screen is in, or undefined while it is being asked for (and without a session). */
  view: TranscriptViewChoice | undefined;
  /** Switch a session to a view, on this screen at once, and keep it. Changes no setting. */
  setSessionView: (sessionId: string, view: TranscriptViewChoice) => Promise<void>;
}

const SessionViewContext = createContext<SessionViewContextValue | null>(null);

interface RawResponse {
  status?: string;
  error?: string;
  viewMode?: unknown;
}

/**
 * The chat view of the session on screen (GET_SESSION_VIEW / SAVE_SESSION_VIEW / SESSION_VIEW_DELETED, #777).
 *
 * A session keeps the view it is in: the backend records the default of the moment it is first shown, and a switch on
 * the screen replaces it. The settings only say what a session starts in, and a switch writes no setting. Changing the
 * default moves one session alone, the chat screen the user was on last: the backend drops its view, and it is asked
 * for again.
 */
export function SessionViewProvider({ children }: { children: ReactNode }) {
  const { isConnected, send, subscribe } = useBridgeContext();
  const queryClient = useQueryClient();
  const sessionId = useSessionContext().currentSessionId;
  const workingDir = useWorkingDirOrNull()?.workingDirectory;

  const query = useQuery<TranscriptViewChoice, Error>({
    queryKey: [MessageType.GET_SESSION_VIEW, sessionId],
    // The working directory decides which project's default a session without a view starts in.
    enabled: isConnected && !!sessionId && !!workingDir,
    // What this screen shows. Another screen switching the same session does not move this one.
    staleTime: Infinity,
    queryFn: async () => {
      const response = (await send(MessageType.GET_SESSION_VIEW, { sessionId, workingDir })) as RawResponse;
      if (response?.status === 'ok' && isTranscriptViewChoice(response.viewMode)) return response.viewMode;
      throw new Error(response?.error ?? 'Failed to read the session view');
    },
  });

  const setSessionView = useCallback(
    async (id: string, view: TranscriptViewChoice) => {
      const queryKey = [MessageType.GET_SESSION_VIEW, id];
      // A first read still on its way would answer with the view from before this switch.
      void queryClient.cancelQueries({ queryKey }, { revert: false });
      queryClient.setQueryData(queryKey, view);
      try {
        const response = (await send(MessageType.SAVE_SESSION_VIEW, { sessionId: id, viewMode: view })) as RawResponse;
        if (response?.status !== 'ok') throw new Error(response?.error ?? 'Failed to save the session view');
      } catch (error) {
        // The screen keeps what was picked; only a later visit falls back.
        console.warn('Failed to save the session view:', error);
      }
    },
    [queryClient, send],
  );

  useEffect(
    () =>
      subscribe(MessageType.SESSION_VIEW_DELETED, (message) => {
        const deleted = (message.payload as { sessionId?: string | null } | undefined)?.sessionId;
        // Sent to this screen alone: the chat it holds has not started, and what it picked waits in the page.
        if (deleted === null) setPendingTranscriptView(null);
        else if (deleted) void queryClient.invalidateQueries({ queryKey: [MessageType.GET_SESSION_VIEW, deleted] });
      }),
    [subscribe, queryClient],
  );

  const value = useMemo(() => ({ view: query.data, setSessionView }), [query.data, setSessionView]);

  return <SessionViewContext.Provider value={value}>{children}</SessionViewContext.Provider>;
}

export function useSessionViewOrNull(): SessionViewContextValue | null {
  return useContext(SessionViewContext);
}
