import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef, ReactNode } from 'react';
import { instanceToPlain, plainToInstance } from 'class-transformer';
import { useNavigate, useLocation } from 'react-router-dom';
import { SessionState } from '../types';
import { SessionMetaDto } from '../dto';
import { SessionNewsJournal, applyUpdate, putNewsOnto } from '../utils/sessionUpdates';
import type { SessionServiceError } from '../api/modules/SessionsApi';
import { useBridgeContext } from './BridgeContext';
import { useApi } from './ApiContext';
import { useWorkingDir } from './WorkingDirContext';
import { useSettingsOrNull } from './SettingsContext';
import { SettingKey } from '@/types/settings';
import { useClaudeSettings } from './ClaudeSettingsContext';
import { getAdapter, onBridgeReady } from '../adapters';
import { getLogForwarder } from '../api/logging';
import { toTitle } from '../mappers/sessionTransformer';
import { Route, routeToPath, sessionToPath, parseSessionIdFromPath, parseRunFromPath, withWorkingDir, withRootDir } from '../router/routes';
import { InputMode, getAvailableModes, resolveConfiguredInputMode, FALLBACK_INPUT_MODE } from '../types/chatInput';
import {isJetBrains} from "@/config/environment.ts";
import { MessageType } from '@/shared';
import toast from 'react-hot-toast';
import type { GeneratedSessionTitle } from './generatedTitle';
import { useArchivedSessionToast } from '@/hooks/useArchivedSessionToast';


interface SessionContextValue {
  // State (currentSessionId is derived from URL — single source of truth)
  currentSessionId: string | null;
  currentSession: SessionMetaDto | null;
  sessions: SessionMetaDto[];
  /** The newest generated title, or null before any has arrived in this window. */
  generatedTitle: GeneratedSessionTitle | null;
  /** Non-fatal reason the backend couldn't list sessions (e.g. WSL host mismatch on win32). */
  sessionsServiceError: SessionServiceError | null;
  sessionState: SessionState;
  isLoading: boolean;
  workingDirectory: string | null;

  // Input mode
  inputMode: InputMode;
  /**
   * The mode to ask a spawning CLI for, or null to let the CLI read its own
   * settings. Differs from `inputMode` only while nothing has established a mode
   * yet: the composer must still show something (the app fallback), but asking the
   * CLI for that fallback would override the user's configured default.
   */
  requestedInputMode: InputMode | null;
  setInputMode: (mode: InputMode) => void;
  cycleInputMode: () => void;
  /** 현재 가용한 모드 목록 (모드 선택 패널이 표시할 항목) */
  availableModes: InputMode[];
  /** CLI가 통보한 실제 적용 모드(system/init.permissionMode)를 이 세션의 모드로 반영한다. */
  syncEffectiveMode: (mode: InputMode) => void;

  // Auto mode availability (CLI가 결정 — ChatStream에서 푸시)
  autoModeAvailable: boolean;
  setAutoModeAvailable: (available: boolean) => void;
  /** auto 요청이 CLI에서 강등됐을 때 인풋배너로 안내할지 여부 */
  autoFallbackNotice: boolean;
  notifyAutoFallback: () => void;
  dismissAutoFallback: () => void;

  // Actions
  navigateToSession: (sessionId: string, sessionDir?: string, handoff?: SessionHandoff) => void;
  navigateToNewSession: () => void;
  loadSessions: () => Promise<void>;
  /**
   * Archive a session or bring it back, in the record the session-management MCP keeps. The lists read again once
   * the backend says it is done; a refusal is shown as a toast.
   */
  setSessionArchived: (sessionId: string, archived: boolean) => Promise<boolean>;
  /**
   * Put a session under another one, or at the top level when [parentSessionId] is null. The package records the
   * link and the backend tells the lists to read again; a refusal is shown as a toast.
   */
  setSessionParent: (sessionId: string, parentSessionId: string | null) => Promise<void>;
  /**
   * Append the next page of sessions. No-op while one is already in flight or
   * when the list is complete, so a scroll handler can call it freely.
   */
  loadMoreSessions: () => Promise<void>;
  /**
   * Fetch every remaining session at once. Searching needs this: a title the
   * user is typing towards may sit in a page that was never fetched, and the
   * filter runs on what the client holds.
   */
  loadAllSessions: () => Promise<void>;
  /**
   * Put one session's row into the list, as the backend sent it.
   *
   * Called with the row that rides along on SESSION_LOADED, so the list holds
   * the session being shown even when that session ranks past the page the
   * webview fetched. See #434.
   */
  mergeSession: (raw: unknown) => void;
  /** Sessions exist beyond the ones loaded. */
  hasMoreSessions: boolean;
  /**
   * How many working directories the loaded sessions were drawn from, or null
   * when the backend did not say. More than one means the list is merged and
   * every row needs to name where it came from.
   */
  scopeDirCount: number | null;
  resetToNewSession: () => void;
  newTab: () => void;
  switchSession: (sessionId: string) => void;
  deleteSession: (sessionId: string) => Promise<void>;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  /**
   * Writes the title this session shows into its transcript, for Claude Desktop to read when the session is opened
   * there. Skipped by the backend when the transcript already has a name of its own.
   */
  nameSessionForDesktop: (sessionId: string) => Promise<void>;
  addNewSession: (sessionId: string, firstPrompt: string, handoff?: SessionHandoff) => void;
  setSessionState: (state: SessionState) => void;
  setWorkingDirectory: (dir: string | null) => void;
  /** Returns true if the session was just created locally (not restored from URL) */
  isNewlyCreatedSession: (sessionId: string) => boolean;
}

/**
 * Top-level sessions fetched per request.
 *
 * Settling a title means reading a transcript, so this is roughly the number of
 * files opened to draw a screen. Comfortably more than the dropdown shows at
 * once, so scrolling has somewhere to go before the next request lands, and far
 * short of the hundreds a project accumulates.
 *
 * Counted in top-level sessions, not rows: each arrives with every session
 * under it (the ones it started through the session-management MCP), so a
 * family is never left half drawn at the end of a page. A page therefore holds
 * at least this many rows and more when a session started others.
 */
export const SESSION_PAGE_SIZE = 30;

/** How long the news about a session the list does not hold must stay quiet before the list is read again. */
const UNKNOWN_SESSION_REFRESH_MS = 5_000;

/** How the CLI's reply to `/rename` begins; the reply is English whatever the UI language. */
const SESSION_RENAMED_REPLY_PREFIX = 'Session renamed to:';

/**
 * Newest first, with rows the list does not show removed.
 *
 * The backend already filters and orders, but pages arrive separately and are
 * concatenated here, so the merged array has to be put back in order. The
 * sidechain filter is kept as well: it costs nothing and means a backend that
 * has not been updated cannot put a row on screen that does not belong there.
 */
function sortSessions(sessions: SessionMetaDto[]): SessionMetaDto[] {
  return sessions
    .filter(s => !s.isSidechain)
    .sort((a, b) => {
      const aTime = a.updatedAt?.getTime() ?? 0;
      const bTime = b.updatedAt?.getTime() ?? 0;
      return bTime - aTime;
    });
}

/**
 * Fold rows into the list, one row per session id, newest first.
 *
 * Ranges are requested by offset, and a session that arrived outside that
 * sequence (the open session carrying its own row, per #434) shifts what any
 * later offset lands on — so the same session can come back in a page that was
 * asked for by number. Keyed by id, arriving late wins: a row fetched now
 * describes the session at least as well as the copy already held.
 */
function mergeSessions(held: SessionMetaDto[], incoming: SessionMetaDto[]): SessionMetaDto[] {
  const byId = new Map(held.map(s => [s.id, s]));
  for (const session of incoming) byId.set(session.id, session);
  return sortSessions([...byId.values()]);
}

/**
 * What the screen being opened is handed, carried as router state.
 *
 * Lives on the navigation rather than in a context field because it describes
 * one arrival and nothing after it: there is no stale value to reset if the user
 * turns back, and no second place that has to be kept in step with the URL.
 */
export interface SessionHandoff {
  /**
   * Text to put in the composer on arrival. A fork sends the message it branched
   * from, which the branch deliberately excludes — without it the user would
   * have to retype from memory the message they were reworking.
   */
  promptText?: string;
  /** The reply and excerpt cards the forked send opened with (an excerpt has no comment). */
  cards?: { quote: string; comment: string }[];
  /**
   * The session being opened already has its transcript on disk. A fork writes the branch before it opens it, so the
   * session is new to the list but not to the disk: `addNewSession` then does not mark it as "just created", and
   * SessionLoader clears the screen and reads the transcript like it does for any session opened from the list.
   */
  hasTranscript?: boolean;
}

const SessionContext = createContext<SessionContextValue | null>(null);

interface SessionProviderProps {
  children: ReactNode;
}

export function SessionProvider({ children }: SessionProviderProps) {
  const { subscribe, isConnected, send } = useBridgeContext();
  const { workingDirectory, setWorkingDirectory, rootDir } = useWorkingDir();
  // Reading the setting only widens the listing scope; without a provider the
  // default (off) is the correct answer, so this must not hard-require one.
  const settingsContext = useSettingsOrNull();
  const includeNested =
    settingsContext?.settings[SettingKey.INCLUDE_NESTED_SESSIONS] ?? false;
  // This setting decides WHICH directories get listed, so listing before it
  // arrives spends a whole scan on an answer that is thrown away the moment the
  // real value lands. Measured here: the discarded narrow scan cost 2273ms and
  // the widened one that replaced it 3242ms, for one screen. Waiting is not a
  // delay — the narrow result was never going to be shown.
  //
  // Absent provider means nobody will ever send a value, so there is nothing to
  // wait for and the default stands.
  const settingsPending = settingsContext?.isLoading ?? false;
  const { settings: claudeSettings } = useClaudeSettings();
  const api = useApi();
  const navigate = useNavigate();
  const location = useLocation();

  const bypassDisabled = claudeSettings.permissions?.disableBypassPermissionsMode === 'disable';

  // currentSessionId is derived from URL (SSOT)
  const bg = location.state?.backgroundLocation;
  const currentPathname = bg?.pathname ?? location.pathname;
  // A run page is about the session that started the task, whose own page it is not under (see Route.RUN).
  const currentSessionId = parseSessionIdFromPath(currentPathname) ?? parseRunFromPath(currentPathname)?.sessionId ?? null;


  const [sessions, setSessions] = useState<SessionMetaDto[]>([]);
  // The rows as of the latest render, for what needs them outside a render: putting a title
  // back when a rename fails, and asking whether the list holds a session the news speaks of.
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  useArchivedSessionToast(sessions);

  // The directory a session's transcript is filed under. A row of the list says it
  // itself: a nested listing, or the listing of a directory a session was opened in
  // before it moved into a worktree (#658), holds rows from other directories than
  // the one the list was asked for. A session the list does not hold has no better
  // answer than the working directory.
  const directoryOfSession = useCallback(
    (sessionId: string): string | undefined =>
      sessionsRef.current.find((s) => s.id === sessionId)?.sessionDir ?? workingDirectory ?? undefined,
    [workingDirectory],
  );
  const [generatedTitle, setGeneratedTitle] = useState<GeneratedSessionTitle | null>(null);
  /**
   * The open session's id, for the list refresh to read without depending on it.
   *
   * A refresh replaces every row, which would drop the row the open session
   * carried in when it ranks past the fetched page (#434) — so the refresh has
   * to know which row to keep. Held in a ref because putting `currentSessionId`
   * in `loadSessions`'s dependencies would rebuild the callback on every session
   * change and re-fire the effects that list on it.
   */
  const currentSessionIdRef = useRef<string | null>(currentSessionId);
  currentSessionIdRef.current = currentSessionId;
  /**
   * Where the next page continues from, or null when the list is complete.
   *
   * One value answers both "is there more" and "where from", so the two cannot
   * drift apart. It is the backend's own walk position rather than a count of
   * rows held here: sessions the list does not show still advance that walk.
   */
  const [nextSessionOffset, setNextSessionOffset] = useState<number | null>(null);
  // Guards against a scroll handler firing a second fetch for the same page
  // before the first lands. A ref, not state, because nothing renders from it
  // and a re-render would defeat the point.
  const loadingMoreRef = useRef(false);
  // The session news that reached this screen lately, and the time the newest list it holds was
  // read, so a list read before some news can have that news put back onto it.
  const newsJournalRef = useRef(new SessionNewsJournal());
  const lastReadAtRef = useRef(0);
  // Sessions the news spoke of that the list does not hold, and the wait before the list is read
  // again to find out whether they exist.
  const unknownSessionIdsRef = useRef(new Set<string>());
  const unknownRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * How many directories the current list spans, as reported by the backend.
   *
   * Held here rather than worked out from `sessions` because the rows cannot
   * answer it. Paging means the list holds the newest N, and those can all sit
   * in one directory while the scope spans several — which is what made a
   * merged list look unmerged until the user scrolled far enough to hit a row
   * from somewhere else.
   */
  const [scopeDirCount, setScopeDirCount] = useState<number | null>(null);
  const [sessionsServiceError, setSessionsServiceError] = useState<SessionServiceError | null>(null);
  const [sessionState, setSessionState] = useState<SessionState>(SessionState.Idle);
  const [isLoading, setIsLoading] = useState(false);
  const newlyCreatedSessionIds = useRef(new Set<string>());

  // 이 세션이 스스로 만들어낸 모드만 담는다 — 사용자가 직접 고른 모드, 또는 CLI가
  // 통보한 실제 적용 모드. 아직 둘 다 없으면 null이고, 그동안은 설정 기본값이 보인다.
  // 설정 기본값을 이 상태에 복사해 넣지 않는 이유: 복사하는 순간 설정 컨텍스트와의
  // 연결이 끊겨, 뒤늦게 도착한 설정을 언제 다시 반영할지 판정하는 플래그가 필요해진다.
  // 그 판정이 설정 로딩 전에 켜져 설정 기본값이 영영 반영되지 않았다(#264).
  const [sessionInputMode, setSessionInputMode] = useState<InputMode | null>(null);
  // addNewSession 시 URL 변경으로 인한 모드 리셋을 건너뛰기 위한 플래그
  const skipNextModeReset = useRef(false);

  // Auto mode 가용성/강등 안내 상태
  const [autoModeAvailable, setAutoModeAvailable] = useState(false);
  const [autoFallbackNotice, setAutoFallbackNotice] = useState(false);

  // 설정 기본값(permissions.defaultMode)은 상태가 아니라 파생값이다. 설정 컨텍스트가
  // 갱신되면 — 그것이 첫 로드든 사용자의 설정 변경이든, 언제 도착하든 — 그대로 따라온다.
  // 설정이 기본 모드를 정하지 않았거나 아직 도착하지 않았으면 null이다.
  const configuredInputMode = resolveConfiguredInputMode(claudeSettings.permissions?.defaultMode);

  // 화면에 보이는 모드. 세션이 만들어낸 값이 있으면 그것이, 없으면 설정 기본값이,
  // 그것도 없으면 앱 최후 기본값이 보인다.
  const inputMode = sessionInputMode ?? configuredInputMode ?? FALLBACK_INPUT_MODE;

  // CLI를 띄울 때 `--permission-mode`로 요구할 모드. 화면에 보이는 모드와 달리 null이
  // 될 수 있다 — 세션이 만들어낸 모드도 없고 설정에서 읽은 기본값도 없는 상태다.
  // 그때 화면은 앱 최후 기본값(ask_before_edit)을 보여주지만, 그 값을 CLI에 요구하면
  // 안 된다: `--permission-mode default`는 "설정을 따르라"가 아니라 "승인을 요구하라"는
  // 뜻이어서 설정의 defaultMode를 덮어쓴다(실측 확인). 플래그를 아예 생략해야 CLI가
  // 자기 설정 파일을 직접 읽어 GUI와 같은 값으로 돈다.
  const requestedInputMode = sessionInputMode ?? configuredInputMode;

  /**
   * A mode the USER just picked: show it, and tell the running CLI about it.
   *
   * Both halves are needed and they are not the same thing. Setting the state
   * alone changed the label and nothing else, because `--permission-mode` is a
   * spawn-time flag and the mode reached the CLI only when the next message
   * respawned it. So a mode picked while Claude was working did nothing at all
   * for the rest of that turn — the reported "auto-accept keeps asking" (#393).
   *
   * Deliberately NOT used by syncEffectiveMode: that one carries a mode the CLI
   * itself reported, and sending it back would tell the CLI what it just told
   * us. The distinction is the whole point of keeping this separate.
   *
   * Fire-and-forget. A CLI that is not running, or that refuses, leaves the
   * spawn-time path to carry the mode on the next message exactly as before, so
   * a failure here costs nothing that was not already the old behaviour.
   */
  const applyUserPickedMode = useCallback((newMode: InputMode) => {
    setSessionInputMode(newMode);
    if (!currentSessionId) return;
    void send(MessageType.SET_PERMISSION_MODE, { inputMode: newMode }).catch(() => {
      // Nothing to recover: the next message respawns under the new flag.
    });
  }, [currentSessionId, send]);

  const setInputMode = useCallback((newMode: InputMode) => {
    applyUserPickedMode(newMode);
  }, [applyUserPickedMode]);

  // 현재 가용한 모드 목록(순환·선택 패널이 공유한다).
  const availableModes = useMemo(
    () => getAvailableModes(bypassDisabled, autoModeAvailable),
    [bypassDisabled, autoModeAvailable],
  );

  const cycleInputMode = useCallback(() => {
    const currentIndex = availableModes.indexOf(inputMode);
    const nextIndex = (currentIndex + 1) % availableModes.length;
    // Same path as picking from the menu: the user chose this one too.
    applyUserPickedMode(availableModes[nextIndex]);
  }, [availableModes, inputMode, applyUserPickedMode]);

  // CLI가 통보한 실제 적용 모드를 반영한다(진실원). 사용자가 플랜 모드를 요청하지
  // 않았는데 CLI가 스스로 플랜 모드로 실행했거나, 스스로 플랜 모드를 벗어난 경우가
  // 여기로 들어온다. 세션을 다시 열 때 백엔드가 복원해주는 마지막 모드도 같은 성격이다.
  const syncEffectiveMode = useCallback((mode: InputMode) => {
    setSessionInputMode(mode);
  }, []);

  const notifyAutoFallback = useCallback(() => setAutoFallbackNotice(true), []);
  const dismissAutoFallback = useCallback(() => setAutoFallbackNotice(false), []);

  // Reset input mode when session changes (URL-driven)
  useEffect(() => {
    // 강등 안내는 세션과 무관하게 항상 새 세션에서 초기화한다.
    setAutoFallbackNotice(false);
    if (skipNextModeReset.current) {
      skipNextModeReset.current = false;
      return;
    }
    // 다른 세션으로 넘어갔으니 이전 세션이 만들어낸 모드는 더 이상 유효하지 않다.
    // 새 세션은 다시 설정 기본값에서 출발한다.
    setSessionInputMode(null);
  }, [currentSessionId]);

  // JetBrains에서 kotlinBridgeReady 이벤트 후 IDE adapter 재초기화
  useEffect(() => {
    const handleBridgeReady = () => {
      onBridgeReady();
    };

    window.addEventListener('kotlinBridgeReady', handleBridgeReady);
    return () => window.removeEventListener('kotlinBridgeReady', handleBridgeReady);
  }, []);

  // Navigation helpers
  //
  // A session runs in the directory it was recorded under, which is not always
  // the one being browsed — listing nested sessions surfaces rows from below the
  // anchor. [sessionDir] carries that per-session directory; the anchor rides
  // along in `rootDir` so the list keeps its scope after the jump instead of
  // silently narrowing to wherever the opened session happens to live.
  const navigateToSession = useCallback((
    sessionId: string,
    sessionDir?: string,
    handoff?: SessionHandoff,
  ) => {
    const dir = sessionDir ?? workingDirectory;
    const path = withWorkingDir(sessionToPath(sessionId), dir);
    navigate(withRootDir(path, rootDir, dir), { replace: isJetBrains(), state: handoff });
  }, [navigate, workingDirectory, rootDir]);

  // Clearing the conversation starts a new session in the SAME place the user
  // was working, so the anchor rides along too. Dropping it would silently
  // collapse the view onto the sub-project, which reads as having entered that
  // project directly and loses the wider tree the user was browsing.
  const navigateToNewSession = useCallback(() => {
    const path = withWorkingDir(routeToPath(Route.NEW_SESSION), workingDirectory);
    navigate(withRootDir(path, rootDir, workingDirectory), { replace: isJetBrains() });
  }, [navigate, workingDirectory, rootDir]);

  // loadSessions - using new API
  const loadSessions = useCallback(async () => {
    if (!isConnected) {
      console.debug('[SessionContext] Not connected, cannot load sessions');
      return;
    }

    // Sessions are listed for where the user is LOOKING FROM, not for where the
    // current session happens to run. The two are the same value until a nested
    // session is opened, at which point the list must keep showing the wider
    // scope instead of narrowing to the session that was just opened.
    if (!rootDir) {
      console.debug('[SessionContext] No root directory set, cannot load sessions');
      return;
    }

    // Scope is not known yet; loading now would list the wrong set of
    // directories and be redone. This effect re-runs when the setting lands.
    if (settingsPending) {
      console.debug('[SessionContext] Settings not loaded yet, deferring session load');
      return;
    }

    try {
      setIsLoading(true);
      console.debug('[SessionContext] Loading sessions from:', rootDir, 'nested:', includeNested);

      const result = await api.sessions.index(rootDir, includeNested, {
        limit: SESSION_PAGE_SIZE,
      });
      // A list read before the one already held says less than it does, so it is not shown.
      if (result.ts !== undefined) {
        if (result.ts < lastReadAtRef.current) return;
        lastReadAtRef.current = result.ts;
      }
      // What the news said after the list was read is not in it, and goes onto it.
      const listed = result.ts === undefined
        ? result.sessions
        : putNewsOnto(result.sessions, result.ts, newsJournalRef.current);
      // A refresh replaces the rows — except the open session's. That row can
      // only have come from the session carrying it in (#434), because the
      // fetched page does not reach far enough to hold it; dropping it would
      // put the header back on its generic label the next time anything asks
      // for the list. Kept only while that session is still the open one, so a
      // row cannot outlive the reason it is here.
      const openSessionId = currentSessionIdRef.current;
      setSessions(prev => {
        const fresh = sortSessions(listed);
        if (!openSessionId || fresh.some(s => s.id === openSessionId)) return fresh;
        const openRow = prev.find(s => s.id === openSessionId);
        return openRow ? mergeSessions(fresh, [openRow]) : fresh;
      });
      setNextSessionOffset(result.hasMore ? result.nextOffset : null);
      setScopeDirCount(result.scopeDirCount);
      setSessionsServiceError(result.serviceError ?? null);
      console.debug('[SessionContext] Loaded CLI sessions:', result.sessions.length, 'hasMore:', result.hasMore);
    } catch (error) {
      console.error('[SessionContext] Failed to load sessions:', error);
      // A transient failure must not keep showing a serviceError from a
      // previous, unrelated successful load (e.g. stale WSL host-mismatch
      // guidance after switching to a normal project).
      setSessionsServiceError(null);
    } finally {
      setIsLoading(false);
    }
  }, [isConnected, api.sessions, rootDir, includeNested, settingsPending]);

  /**
   * Fetch a further range and append it.
   *
   * Shared by "scrolled to the bottom" and "started searching"; they differ
   * only in how much they ask for. Both are no-ops once the list is complete.
   */
  const appendSessions = useCallback(async (limit?: number) => {
    if (!isConnected || !rootDir || settingsPending) return;
    if (nextSessionOffset === null || loadingMoreRef.current) return;

    loadingMoreRef.current = true;
    try {
      setIsLoading(true);
      const result = await api.sessions.index(rootDir, includeNested, {
        offset: nextSessionOffset,
        limit,
      });
      // Merged rather than concatenated: a page is newest-first within itself
      // but the ranges only line up once they are put together, and a row the
      // list already holds must not appear twice.
      const listed = result.ts === undefined
        ? result.sessions
        : putNewsOnto(result.sessions, result.ts, newsJournalRef.current);
      setSessions(prev => mergeSessions(prev, listed));
      setNextSessionOffset(result.hasMore ? result.nextOffset : null);
    } catch (error) {
      console.error('[SessionContext] Failed to load more sessions:', error);
    } finally {
      loadingMoreRef.current = false;
      setIsLoading(false);
    }
  }, [isConnected, api.sessions, rootDir, includeNested, settingsPending, nextSessionOffset]);

  /**
   * Put the row for one session into the list.
   *
   * The list arrives one page at a time, so the session being opened can be
   * absent from every row the webview holds — and everything read off a row
   * (the header title, the directory a switch navigates to) then falls back or
   * fails for a session that opens perfectly well. The backend sends that
   * session's own row with SESSION_LOADED, and this puts it where the rest of
   * the app already looks instead of adding a second place to look. See #434.
   *
   * Takes the row as the backend sent it and runs the same DTO conversion the
   * list does, so a merged row and a listed row cannot describe the same
   * session differently.
   */
  const mergeSession = useCallback((raw: unknown, readAt = 0) => {
    if (!raw || typeof raw !== 'object') return;
    const session = plainToInstance(SessionMetaDto, raw);
    // The row holds what the news said up to the time it was read; what the news said after goes onto it.
    const held = putNewsOnto([session], readAt, newsJournalRef.current);
    // A row made before the transcript exists never takes the place of a row the list holds.
    const provisional = session.provisional === true;
    // A row the news since deleted is not put into the list.
    if (held.length > 0) {
      setSessions(prev => (provisional && prev.some(s => s.id === session.id) ? prev : mergeSessions(prev, held)));
    }
  }, []);

  const loadMoreSessions = useCallback(
    () => appendSessions(SESSION_PAGE_SIZE),
    [appendSessions],
  );

  // No limit: ask for everything that is left, in one request.
  const loadAllSessions = useCallback(() => appendSessions(undefined), [appendSessions]);

  // Listen for state changes from Kotlin
  useEffect(() => {
    const unsubscribe = subscribe(MessageType.STATE_CHANGE, (message) => {
      const state = message.payload?.state as SessionState;
      if (state) {
        setSessionState(state);
      }
    });
    return unsubscribe;
  }, [subscribe]);

  /**
   * News spoke of a session this list does not hold (one past the page read, or one that has
   * just come to exist). Several pieces of news about it usually follow one another, so the list
   * is read again once they have stopped for a while, rather than once for each. A session the
   * list still does not hold after that is not one this screen shows, and what was said of it is
   * not needed: when it is shown, the list that shows it is newer than the news.
   */
  const scheduleUnknownSessionRefresh = useCallback((sessionId: string) => {
    unknownSessionIdsRef.current.add(sessionId);
    if (unknownRefreshTimerRef.current) clearTimeout(unknownRefreshTimerRef.current);
    unknownRefreshTimerRef.current = setTimeout(() => {
      unknownRefreshTimerRef.current = null;
      const stillUnknown = [...unknownSessionIdsRef.current].some(id => !sessionsRef.current.some(s => s.id === id));
      unknownSessionIdsRef.current.clear();
      if (stillUnknown) void loadSessions();
    }, UNKNOWN_SESSION_REFRESH_MS);
  }, [loadSessions]);

  useEffect(() => () => {
    if (unknownRefreshTimerRef.current) clearTimeout(unknownRefreshTimerRef.current);
  }, []);

  // Subscribe to SESSIONS_UPDATED for cross-tab session list sync
  useEffect(() => {
    const unsubscribe = subscribe(MessageType.SESSIONS_UPDATED, (message) => {
      const { action, session, ts } = message.payload as {
        action: string;
        session: { sessionId: string; title?: string; generated?: boolean; sessionMark?: unknown };
        /** Where this news stands among the others. Missing from a backend that does not say. */
        ts?: number;
      };
      if (action === 'refresh') {
        // Something changed that no single row names. The list is read again.
        void loadSessions();
        return;
      }
      if (action === 'create') {
        // A session came to exist, and the news carries its row (the one the creating tab drew, or the one
        // read from its transcript, which replaces the drawn one). The row holds what the news said up to
        // `ts`; what was said after goes onto it.
        if (typeof ts === 'number' && session?.sessionId) {
          newsJournalRef.current.record({ kind: 'create', ts, sessionId: session.sessionId, row: session });
        }
        mergeSession(session, ts ?? 0);
        return;
      }
      if (action === 'delete') {
        if (!session?.sessionId) return;
        if (typeof ts === 'number') newsJournalRef.current.record({ kind: 'delete', ts, sessionId: session.sessionId });
        setSessions(prev => prev.filter(s => s.id !== session.sessionId));
        return;
      }
      if (action === 'update') {
        // Some items of ONE session changed. The row turns to them at once, and the list is not
        // read for it: that read is slow with several screens open, and a chat showing the session
        // must not wait for it. A list read before this news is put right when it arrives, by `ts`.
        const { sessionId, generated, ...fields } = session ?? ({} as typeof session);
        if (!sessionId) return;
        // A title Claude Code just generated arrives with the flag, which is about how it is shown
        // (letter by letter) and not an item of the session; one a user typed does not.
        if (generated === true && typeof fields.title === 'string') {
          setGeneratedTitle({ sessionId, title: fields.title, arrivedAt: Date.now() });
        }
        if (typeof ts === 'number') newsJournalRef.current.record({ kind: 'update', ts, sessionId, fields });
        setSessions(prev => {
          const next = prev.map(s => (s.id === sessionId ? applyUpdate(s, fields) : s));
          // A row is placed by the time of its last activity, so a row whose time changed moves, as it would
          // in the list a read gives.
          return 'lastTimestamp' in fields ? sortSessions(next) : next;
        });
        if (!sessionsRef.current.some(s => s.id === sessionId)) scheduleUnknownSessionRefresh(sessionId);
      }
    });
    return unsubscribe;
  }, [subscribe, loadSessions, mergeSession, scheduleUnknownSessionRefresh]);

  // `/rename` ends with the CLI saying "Session renamed to: <name>" as a reply.
  // That reply is the proof the name was recorded, so it is the moment to ask for
  // the list again; refreshing earlier would read the transcript before the name
  // is in it.
  useEffect(() => {
    const unsubscribe = subscribe(MessageType.CLI_EVENT, (message) => {
      const event = (message.payload ?? {}) as {
        type?: string;
        message?: { content?: Array<{ type?: string; text?: string }> };
      };
      if (event.type !== 'assistant') return;
      const renamed = event.message?.content?.some(
        block => block.type === 'text' && block.text?.startsWith(SESSION_RENAMED_REPLY_PREFIX),
      );
      if (renamed) void loadSessions();
    });
    return unsubscribe;
  }, [subscribe, loadSessions]);

  const resetToNewSession = useCallback(() => {
    // URL change is the SSOT — SessionLoader reacts to clear state + reset
    navigateToNewSession();

    api.sessions.create().catch(error => {
      console.error('[SessionContext] Failed to clear CLI session:', error);
    });
  }, [api.sessions, navigateToNewSession]);

  const newTab = useCallback(() => {
    getAdapter().newTab().catch(error => {
      console.error('[SessionContext] Failed to open new tab:', error);
    });
  }, []);

  const switchSession = useCallback((sessionId: string) => {
    console.debug('[SessionContext] switchSession called with:', sessionId);

    const target = sessions.find(s => s.id === sessionId);
    if (target) {
      // URL change is the SSOT — SessionLoader reacts to clear state + load messages
      navigateToSession(sessionId, target.sessionDir);
    } else {
      console.warn('[SessionContext] Session not found in list:', sessionId);
    }
  }, [sessions, navigateToSession]);

  const deleteSession = useCallback(async (sessionId: string) => {
    try {
      await api.sessions.destroy(sessionId, directoryOfSession(sessionId));
      setSessions(prev => prev.filter(s => s.id !== sessionId));
      if (currentSessionId === sessionId) {
        setSessionState(SessionState.Idle);
        navigateToNewSession();
      }
    } catch (error) {
      console.error('[SessionContext] Failed to delete session:', error);
    }
  }, [currentSessionId, api.sessions, navigateToNewSession, directoryOfSession]);

  const setSessionArchived = useCallback(async (sessionId: string, archived: boolean): Promise<boolean> => {
    try {
      const answer = (await send(MessageType.SET_SESSION_ARCHIVED, { sessionId, archived })) as { status?: string; error?: string };
      if (answer?.status !== 'ok') throw new Error(answer?.error ?? 'Could not change whether the session is archived.');
      // The lists are told to read again by the backend (SESSIONS_UPDATED refresh).
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not change whether the session is archived.');
      return false;
    }
  }, [send]);

  const setSessionParent = useCallback(async (sessionId: string, parentSessionId: string | null) => {
    try {
      const answer = (await send(MessageType.SET_SESSION_PARENT, { sessionId, parentSessionId })) as { status?: string; error?: string };
      if (answer?.status !== 'ok') throw new Error(answer?.error ?? 'Could not change which session this one is under.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not change which session this one is under.');
    }
  }, [send]);

  const renameSession = useCallback(async (sessionId: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;

    // Optimistic update so the new title shows immediately. The backend has the
    // CLI run `/rename`, which can take seconds when no CLI is running the session,
    // and broadcasts SESSIONS_UPDATED to other tabs once it is done.
    const previousTitles = sessionsRef.current.filter(s => s.id === sessionId).map(s => s.title);
    setSessions(prev => prev.map(s =>
      s.id === sessionId
        ? Object.assign(Object.create(Object.getPrototypeOf(s)), s, { title: trimmed })
        : s
    ));

    try {
      await api.sessions.rename(sessionId, trimmed, directoryOfSession(sessionId));
    } catch (error) {
      console.error('[SessionContext] Failed to rename session:', error);
      // The name was not recorded, so showing it would be telling the user
      // something that a reload takes back. Put the old one back, unless a newer
      // name has arrived in the meantime.
      const [previousTitle] = previousTitles;
      if (previousTitle !== undefined) {
        setSessions(prev => prev.map(s =>
          s.id === sessionId && s.title === trimmed
            ? Object.assign(Object.create(Object.getPrototypeOf(s)), s, { title: previousTitle })
            : s
        ));
      }
    }
  }, [api.sessions, directoryOfSession]);

  const nameSessionForDesktop = useCallback(async (sessionId: string) => {
    const session = sessionsRef.current.find((s) => s.id === sessionId);
    const title = (session?.fullTitle || session?.title || '').trim();
    if (!title) return;
    await api.sessions.updateDesktopTitle(sessionId, title, directoryOfSession(sessionId));
  }, [api.sessions, directoryOfSession]);

  const addNewSession = useCallback((
    sessionId: string,
    firstPrompt: string,
    handoff?: SessionHandoff,
  ) => {
    const now = new Date();
    const newSession = Object.assign(new SessionMetaDto(), {
      id: sessionId,
      title: toTitle(firstPrompt),
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      isSidechain: false,
    });
    // The mark says the first send is on screen and not on disk yet, so SessionLoader must neither clear nor read.
    // A branch is the other way round: its transcript was written before it was opened, and the screen still holds
    // the session it came from (#719).
    if (!handoff?.hasTranscript) newlyCreatedSessionIds.current.add(sessionId);
    setSessions(prev => [newSession, ...prev]);

    // Hand the very same row to every other window.
    //
    // This row is the only one that exists right now: the transcript the lists
    // read is not written for several more seconds, so a window that was told
    // to refresh instead would read a folder that still lacks this session.
    // Sending the row rather than a "go and look" means the side panel and the
    // other tabs show what this dropdown shows, at the same moment, worded the
    // same way — the title here is derived from the prompt, and deriving it
    // twice is how two lists start disagreeing.
    //
    // Fire and forget: this is a courtesy to other windows, and a failed relay
    // costs them the head start, not the session. The backend's own refresh
    // still arrives once the file lands.
    void send(MessageType.SESSION_STARTED, {
      sessionId,
      workingDir: workingDirectory ?? undefined,
      session: instanceToPlain(newSession),
    }).catch(() => {});

    // addNewSession은 사용자가 모드를 선택한 직후 호출되므로
    // URL 변경으로 인한 모드 리셋을 건너뜀
    skipNextModeReset.current = true;
    // URL change is the SSOT — navigating IS the session creation
    navigateToSession(sessionId, undefined, handoff);
  }, [navigateToSession, send, workingDirectory]);

  const isNewlyCreatedSession = useCallback((sessionId: string) => {
    return newlyCreatedSessionIds.current.has(sessionId);
  }, []);

  // The mark only covers the stay in the session that was just created: the first
  // send is on screen but not on disk yet, so SessionLoader must neither wipe nor
  // reload it. Once the user leaves, the screen is rebuilt from the transcript
  // like any other session — a mark that outlived the stay made every later
  // return skip both the clearing and the loading, and the conversation of the
  // session the user came from stayed under this session's title (#610).
  const previousSessionIdRef = useRef<string | null>(currentSessionId);
  useEffect(() => {
    const previous = previousSessionIdRef.current;
    previousSessionIdRef.current = currentSessionId;
    if (previous && previous !== currentSessionId) {
      newlyCreatedSessionIds.current.delete(previous);
    }
  }, [currentSessionId]);

  // LogForwarder에 현재 세션 ID 동기화
  useEffect(() => {
    getLogForwarder()?.setSessionId(currentSessionId);
  }, [currentSessionId]);

  const currentSession = useMemo(() => {
    return sessions.find(s => s.id === currentSessionId) ?? null;
  }, [sessions, currentSessionId]);

  const value: SessionContextValue = {
    currentSessionId,
    currentSession,
    sessions,
    sessionsServiceError,
    sessionState,
    isLoading,
    workingDirectory,
    inputMode,
    requestedInputMode,
    setInputMode,
    cycleInputMode,
    availableModes,
    syncEffectiveMode,
    autoModeAvailable,
    setAutoModeAvailable,
    autoFallbackNotice,
    notifyAutoFallback,
    dismissAutoFallback,
    navigateToSession,
    navigateToNewSession,
    loadSessions,
    setSessionArchived,
    setSessionParent,
    loadMoreSessions,
    loadAllSessions,
    mergeSession,
    hasMoreSessions: nextSessionOffset !== null,
    scopeDirCount,
    resetToNewSession,
    newTab,
    switchSession,
    deleteSession,
    renameSession,
    nameSessionForDesktop,
    addNewSession,
    setSessionState,
    setWorkingDirectory,
    isNewlyCreatedSession,
    generatedTitle,
  };

  return (
    <SessionContext.Provider value={value}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSessionContext() {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error('useSessionContext must be used within a SessionProvider');
  }
  return context;
}

/**
 * Like {@link useSessionContext} but returns null instead of throwing when there
 * is no provider. For deeply-nested, broadly-reused components (a message
 * renderer, a tool card) that want the current session when available but must
 * not hard-depend on the provider being mounted — mirrors
 * {@link useWorkingDirOrNull}.
 */
export function useSessionContextOrNull() {
  return useContext(SessionContext);
}
