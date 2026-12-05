import { ReactNode, useCallback, useEffect, useRef } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { BridgeProvider, useBridgeContext } from './BridgeContext';
import { ApiProvider, useApiContext } from './ApiContext';
import { SessionProvider, useSessionContext } from './SessionContext';
import { ChatStreamProvider, useChatStreamContext } from './ChatStreamContext';
import { ThemeProvider } from './ThemeContext';
import { SettingsProvider } from './SettingsContext';
import { SessionViewProvider } from './SessionViewContext';
import { ZoomProvider } from './ZoomContext';
import { useChatWindowConfig } from '@/hooks/useChatWindowConfig';
import { ClaudeSettingsProvider, useClaudeSettings } from './ClaudeSettingsContext';
import { AuthProvider } from './AuthContext';
import { TopBarProvider } from './TopBarContext';
import { CliConfigProvider } from './CliConfigContext';
import { FableProbeProvider } from './FableProbeContext';
import { ChatInputFocusProvider } from './ChatInputFocusContext';
import { OnboardingProvider } from './OnboardingContext';
import { ChatInputStateProvider } from './ChatInputStateContext';
import { IdeSelectionProvider } from './IdeSelectionContext';
import type { IdeSelectionPayload } from '@/hooks/useIdeSelection';
import { WorkingDirProvider, useWorkingDir, readWorkingDirFromUrl } from './WorkingDirContext';
import { WorkflowStateProvider } from './WorkflowStateContext';
import { ScheduledMessagesProvider } from './ScheduledMessagesContext';
import { AutoResumeOverrideProvider } from './AutoResumeOverrideContext';
import { AllowAllCommandsProvider } from './AllowAllCommandsContext';
import { SideQuestionProvider } from './SideQuestionContext';
import { CommandPaletteProvider } from '../commandPalette/CommandPaletteProvider';
import { useApi } from './ApiContext';
import { SessionState } from '../types';
import type { LoadedMessageDto } from '../types';
import { MessageType } from '@/shared';
import { isValidInputMode } from '@/types/chatInput';
import { isGapAboveView } from '@/utils/gapWall';
import { whenScrollQuiet } from '@/utils/scrollGate';

interface AppProvidersProps {
  children: ReactNode;
}

/**
 * SessionLoader - Reactive session management driven by URL (SSOT)
 *
 * currentSessionId is derived from URL pathname in SessionContext.
 * This component reacts to currentSessionId changes and automatically:
 * 1. Clears previous session state (messages, tools, diffs)
 * 2. Loads new session messages from backend
 * 3. Guards against stale SESSION_LOADED responses
 *
 * Also handles:
 * - Loading session list on connect
 * - Reconnection recovery (isConnected false→true)
 * - Redirecting a URL whose session is not on disk (the backend says so; the
 *   session list is one page and cannot answer it — see #433)
 *
 * Exported for tests: mounting the whole provider tree to reach it would drag in
 * every context it sits under, and the behaviour being covered is this
 * component's alone.
 */
export function SessionLoader({ children }: { children: ReactNode }) {
  const { isConnected } = useApiContext();
  const { subscribe, send } = useBridgeContext();
  const api = useApi();
  const {
    loadSessions, currentSessionId, navigateToNewSession, mergeSession,
    isNewlyCreatedSession, setSessionState, syncEffectiveMode,
  } = useSessionContext();
  const { loadMessages, refreshMessages, resumeTurn, prependOlderMessages, appendNewerMessages, jumpToMessages, resetForSessionSwitch } = useChatStreamContext();
  // The window's size, read when a page arrives rather than closed over: a page that
  // answers a request made before the setting changed is still cut by the current one.
  const windowConfig = useChatWindowConfig();
  const windowConfigRef = useRef(windowConfig);
  windowConfigRef.current = windowConfig;
  // Not read directly — it is what makes the session-loading effect re-run when
  // a navigation swaps the working directory alongside the session id.
  const { workingDirectory } = useWorkingDir();

  // The session whose newest page was asked for again because another program wrote to its transcript: that page is
  // joined to what is held (unchanged entries keep their objects) instead of replacing it, so the screen does not flicker.
  const externalRefreshFor = useRef<string | null>(null);

  // Ref to track currentSessionId for SESSION_LOADED validation (avoids stale closure)
  const currentSessionIdRef = useRef<string | null>(currentSessionId);
  currentSessionIdRef.current = currentSessionId;

  // Counts the times what the transcript holds was replaced by another run of messages. A page that was waiting to be
  // shown (see utils/scrollGate) belongs to the run held when it arrived.
  const transcriptRunRef = useRef(0);

  // Track previous values for change detection
  const prevSessionIdRef = useRef<string | null | undefined>(undefined); // undefined = not yet initialized
  const prevConnectedRef = useRef(false);
  // 1. Load session list on connect
  useEffect(() => {
    if (isConnected) {
      console.debug('[SessionLoader] Bridge connected, loading sessions...');
      loadSessions();
    }
  }, [isConnected, loadSessions]);

  // 2. React to currentSessionId changes OR reconnection
  //    This is the CORE reactive effect — replaces manual orchestration in switchSession/resetToNewSession
  useEffect(() => {
    if (!isConnected) {
      prevConnectedRef.current = false;
      return;
    }

    const sessionChanged = prevSessionIdRef.current !== currentSessionId;
    const reconnected = !prevConnectedRef.current && prevSessionIdRef.current !== undefined;

    prevSessionIdRef.current = currentSessionId;
    prevConnectedRef.current = true;

    // Nothing to do if nothing relevant changed
    if (!sessionChanged && !reconnected) return;

    console.debug('[SessionLoader] Session reaction:', {
      currentSessionId,
      sessionChanged,
      reconnected,
    });

    // Clear previous session state (messages, streaming, tools, diffs)
    // Skip reset for:
    // - Newly created sessions: first user message was just added by sendMessage
    // - Reconnections: loadMessages will overwrite; clearing first causes flicker
    if (!reconnected && !(currentSessionId && isNewlyCreatedSession(currentSessionId))) {
      resetForSessionSwitch();
    }
    setSessionState(SessionState.Idle);

    // Load session messages (skip for new/empty sessions and newly created sessions).
    if (currentSessionId && !isNewlyCreatedSession(currentSessionId)) {
      // Read the directory from the URL rather than letting the API fall back
      // to its configured one. Opening a session nested under the directory
      // being browsed changes the session id and the working dir in the same
      // navigation, and the API's copy is refreshed by a separate effect — so
      // the fallback can still hold the previous directory here and the lookup
      // misses, leaving the conversation blank.
      api.sessions.load(currentSessionId, readWorkingDirFromUrl());
    }
  }, [currentSessionId, workingDirectory, isConnected, resetForSessionSwitch, setSessionState, api.sessions, isNewlyCreatedSession]);

  // 2b. A program this backend does not run (a session woken by the session-management MCP, one running in the
  //     desktop app) wrote to the transcript of the session shown: read it again, the same read that opened it, so
  //     the screen follows the session while it works instead of staying on what it read at the start. The backend
  //     sends this only for a session it does not run itself; one it runs is streamed.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribe(MessageType.SESSION_EXTERNALLY_CHANGED, (message) => {
      const sid = message.payload?.sessionId as string | undefined;
      if (!sid || sid !== currentSessionIdRef.current) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        externalRefreshFor.current = sid;
        void Promise.resolve(api.sessions.load(sid, readWorkingDirFromUrl())).catch(() => {
          externalRefreshFor.current = null;
        });
      }, 150);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [subscribe, api.sessions]);

  // 3. Subscribe to SESSION_LOADED — with sessionId guard against stale responses
  useEffect(() => {
    return subscribe(MessageType.SESSION_LOADED, (message) => {
      if (message.payload?.messages) {
        const rawMessages = message.payload.messages as LoadedMessageDto[];
        const sid = message.payload?.sessionId as string | undefined;
        const prepend = message.payload?.prepend as boolean | undefined;
        const append = message.payload?.append as boolean | undefined;
        const around = message.payload?.around as boolean | undefined;
        // The cursor the request named is gone from the chain: this is the newest
        // page, sent to start over from (see backend loadSessionMessages).
        const reset = message.payload?.reset as boolean | undefined;
        const hasMore = message.payload?.hasMore as boolean | undefined;
        // The cursor an older page was asked for with: tells which side of a gap it belongs to.
        const beforeUuid = message.payload?.beforeUuid as string | undefined;
        // The page runs right up to the entry the request named to stop at: the gap it was filling is closed.
        const reached = message.payload?.reached as boolean | undefined;
        const lastReportedMode = message.payload?.lastReportedMode as string | null | undefined;
        const sessionMissing = message.payload?.sessionMissing as boolean | undefined;
        const turnStartedAt = message.payload?.turnStartedAt as number | null | undefined;

        // Guard: ignore stale responses from previously requested sessions
        if (sid && sid !== currentSessionIdRef.current) {
          console.debug('[SessionLoader] Ignoring stale SESSION_LOADED for:', sid, '(current:', currentSessionIdRef.current, ')');
          return;
        }

        // The URL names a session whose transcript is not on disk. This is the
        // only ground for leaving a session URL: the backend looked for the file
        // and it was not there. A session that merely sits past the first page of
        // the session list is present and opens fine, so the list cannot be asked
        // this question. See #433.
        //
        // A newly created session has no transcript until its first message is
        // written, so it is excluded — the same exclusion the empty-load skip
        // below makes, for the same reason.
        if (sessionMissing && sid && !isNewlyCreatedSession(sid)) {
          console.warn('[SessionLoader] Session from URL is not on disk, redirecting:', sid);
          navigateToNewSession();
          return;
        }

        // Put this session's own row into the list before anything reads off
        // it. The list is one page, so a session ranked past that page is not
        // among the rows held and the header would fall back to its generic
        // label for a session that opened fine. See #434.
        mergeSession(message.payload?.session);

        // Skip empty loads for newly created sessions — their first user message
        // hasn't been written to JSONL yet, so loading would wipe local state.
        if (sid && isNewlyCreatedSession(sid) && rawMessages.length === 0) {
          console.debug('[SessionLoader] Skipping empty SESSION_LOADED for newly created session:', sid);
          return;
        }

        // The newest page replaces what is held. Anything else is a page of the same
        // transcript, joined to what is held where the window says it belongs.
        const isNewestPage = reset === true || (!prepend && !append && !around);
        console.debug('[SessionLoader] Session loaded:', rawMessages.length, 'messages, prepend:', !!prepend, 'append:', !!append, 'around:', !!around, 'reset:', !!reset, 'hasMore:', !!hasMore);
        if (isNewestPage && sid && externalRefreshFor.current === sid) {
          externalRefreshFor.current = null;
          refreshMessages(rawMessages, !!hasMore);
          // The person is looking at the screen that just drew what the other program wrote: it is read.
          if (!document.hidden) void Promise.resolve(send(MessageType.MARK_SESSION_READ, { sessionId: sid })).catch(() => undefined);
        } else if (isNewestPage) {
          transcriptRunRef.current++;
          loadMessages(rawMessages, !!hasMore);
        } else if (prepend || append) {
          const run = transcriptRunRef.current;
          const add = () => {
            // Another session, or another run of this one, since the page arrived: it has no place there.
            if (sid && sid !== currentSessionIdRef.current) return;
            if (run !== transcriptRunRef.current) return;
            if (prepend) prependOlderMessages(rawMessages, !!hasMore, beforeUuid, !!reached);
            else appendNewerMessages(rawMessages, !!reached);
          };
          // On iOS, adding a page above the reader while they scroll shifts the content, and the scroll correction that
          // keeps it in place may be undone. Such a page is only added once scrolling has stopped (see
          // utils/scrollGate). A newer page that goes in below them moves nothing and is added at once.
          if (append && !isGapAboveView()) add();
          else whenScrollQuiet(add);
        } else {
          transcriptRunRef.current++;
          jumpToMessages(rawMessages, !!hasMore, windowConfigRef.current);
        }

        // A turn was already running when this screen attached (a reload, a tab opened
        // again). This screen did not see it start, so it would draw an idle composer
        // (no stop button) over a CLI that is working until the answer arrived. The
        // CLI's own events carry the turn from here to its result (#673).
        if (!prepend && !append && !around && typeof turnStartedAt === 'number') {
          resumeTurn(turnStartedAt);
        }

        // Restore the permission mode this session was last running under, found
        // within the newest page (backend never returns this on an older/prepend
        // page). Null means the newest page carried no mode within its bounds —
        // "too far back to look" per the backend's page-only search — so the
        // composer falls back to the configured default via syncInitialInputMode,
        // same as a session with no prior mode at all.
        if (isNewestPage && isValidInputMode(lastReportedMode)) {
          syncEffectiveMode(lastReportedMode);
        }
      }
    });
  }, [subscribe, send, loadMessages, refreshMessages, resumeTurn, prependOlderMessages, appendNewerMessages, jumpToMessages, isNewlyCreatedSession, syncEffectiveMode, navigateToNewSession, mergeSession]);

  return <>{children}</>;
}

/**
 * Combined provider wrapper for the entire application.
 *
 * Hierarchy:
 * 1. BridgeProvider - Kotlin IPC bridge (foundation)
 * 2. BrowserRouter - react-router path-based routing
 * 3. ApiProvider - ClaudeCodeApi initialization (depends on Bridge)
 * 4. WorkingDirProvider - Working directory management (depends on Bridge + Api)
 * 5. CliConfigProvider - CLI config (control_response) cache (depends on Bridge + WorkingDir)
 * 6. SettingsProvider - IDE settings (terminal, theme, etc.) (depends on Bridge)
 * 6a. ZoomProvider - UI zoom level + on-screen indicator (depends on Settings)
 * 7. ClaudeSettingsProvider - Claude Code settings (~/.claude/settings.json) (depends on Bridge)
 * 8. SessionProvider - Session management (depends on Bridge + WorkingDir + Settings)
 * 9. ChatStreamProvider - Chat state + Streaming + Diffs + Tools (depends on Bridge + Session)
 * 10. CommandPaletteProvider - Slash command manager (depends on ChatStream + Session)
 * 11. ThemeProvider - Theme management (depends on Settings)
 * 12. SessionLoader - Reactive session management (depends on Session + ChatStream + Api)
 */

interface ChatProviderBridgeProps {
  children: ReactNode;
}

/**
 * Bridges ChatInputStateProvider and ChatStreamProvider as siblings.
 *
 * ChatStreamProvider must NOT be nested inside ChatInputStateProvider —
 * otherwise every keystroke (which triggers ChatInputStateProvider re-render)
 * would propagate into ChatStreamProvider and all its consumers
 * (MessageBubble, ChatMessageArea, etc.), causing the keystroke lag described
 * in #31.
 *
 * The shared inputRef + setInputCallbackRef let ChatStreamProvider read/clear
 * input without subscribing to ChatInputStateContext.
 */
function ChatProviderBridge(props: ChatProviderBridgeProps) {
  const { children } = props;
  const inputRef = useRef('');
  const setInputCallbackRef = useRef<(value: string) => void>(() => {});

  // Shared IDE-context refs: IdeSelectionProvider writes the live selection /
  // toggle here, ChatStreamProvider reads them inside its stable sendMessage so
  // it can prepend the context tag without re-rendering its consumers on every
  // IDE selection change. Mirrors the inputRef bridge above.
  const currentSelectionRef = useRef<IdeSelectionPayload | null>(null);
  // Starts excluded to match the chip: until IdeSelectionProvider seeds this
  // from the `attachEditorContext` setting, a send must not attach a file the
  // user may have meant to keep back (#237).
  const includeSelectionRef = useRef(false);

  // Mirror of the native `respectGitignore` setting kept as a ref so sendMessage
  // stays stable (no ChatStreamProvider re-render on settings changes).
  const respectGitignoreRef = useRef(false);
  const { settings: claudeSettings } = useClaudeSettings();
  useEffect(() => {
    respectGitignoreRef.current = claudeSettings.respectGitignore ?? false;
  }, [claudeSettings.respectGitignore]);

  const setInput = useCallback((value: string) => {
    setInputCallbackRef.current(value);
  }, []);

  return (
    <ChatStreamProvider
      setInput={setInput}
      inputRef={inputRef}
      currentSelectionRef={currentSelectionRef}
      includeSelectionRef={includeSelectionRef}
      respectGitignoreRef={respectGitignoreRef}
    >
      <ChatInputStateProvider
        inputRef={inputRef}
        setInputCallbackRef={setInputCallbackRef}
      >
        <IdeSelectionProvider
          currentSelectionRef={currentSelectionRef}
          includeSelectionRef={includeSelectionRef}
        >
          <CommandPaletteProvider>
            <ThemeProvider>
              <ChatInputFocusProvider>
                <OnboardingProvider>
                  <SessionLoader>{children}</SessionLoader>
                </OnboardingProvider>
              </ChatInputFocusProvider>
            </ThemeProvider>
          </CommandPaletteProvider>
        </IdeSelectionProvider>
      </ChatInputStateProvider>
    </ChatStreamProvider>
  );
}

/**
 * Scopes side questions (`/btw`) to the session on screen. Sits above the chat
 * stream because that is where questions are dispatched and answers arrive.
 */
function SessionSideQuestionProvider({ children }: { children: ReactNode }) {
  const { currentSessionId } = useSessionContext();
  return <SideQuestionProvider currentSessionId={currentSessionId}>{children}</SideQuestionProvider>;
}

export function AppProviders({ children }: AppProvidersProps) {
  return (
    <BridgeProvider>
      <QueryClientProvider client={queryClient}>
        <TopBarProvider>
        <BrowserRouter>
          <ApiProvider>
            <WorkingDirProvider>
              <CliConfigProvider>
              <FableProbeProvider>
              <SettingsProvider>
                <ZoomProvider>
                <ClaudeSettingsProvider>
                  <AuthProvider>
                    <SessionProvider>
                      <SessionViewProvider>
                      <WorkflowStateProvider>
                        <ScheduledMessagesProvider>
                          <AutoResumeOverrideProvider>
                            <AllowAllCommandsProvider>
                              <SessionSideQuestionProvider>
                                <ChatProviderBridge>{children}</ChatProviderBridge>
                              </SessionSideQuestionProvider>
                            </AllowAllCommandsProvider>
                          </AutoResumeOverrideProvider>
                        </ScheduledMessagesProvider>
                      </WorkflowStateProvider>
                      </SessionViewProvider>
                    </SessionProvider>
                  </AuthProvider>
                </ClaudeSettingsProvider>
                </ZoomProvider>
              </SettingsProvider>
              </FableProbeProvider>
            </CliConfigProvider>
            </WorkingDirProvider>
          </ApiProvider>
        </BrowserRouter>
        </TopBarProvider>
      </QueryClientProvider>
    </BridgeProvider>
  );
}
