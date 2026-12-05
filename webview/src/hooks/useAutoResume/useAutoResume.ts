import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageType,
  ScheduledMessageKind,
  AutoResumeStatusPhase,
  SponsorGate,
  SponsorGateSurface,
  ACCOUNT_POOL_CONTINUE_REMINDER,
  type AccountPoolRecovery,
  type AccountPoolRecoveryResult,
  type ScheduledMessage,
} from '@/shared';
import { LoadedMessageType, getTextContent, isLimitErrorMessage, type LoadedMessageDto } from '@/types';
import { useBridgeContext } from '@/contexts/BridgeContext';
import { useSessionContext } from '@/contexts/SessionContext';
import { useChatStreamContext } from '@/contexts/ChatStreamContext';
import { useSettings } from '@/contexts/SettingsContext';
import { SettingKey } from '@/types/settings';
import { useAutoResumeOverride } from '@/contexts/AutoResumeOverrideContext';
import { useScheduledMessages } from '@/contexts/ScheduledMessagesContext';
import { useAccounts } from '@/hooks/queries/useAccounts';
import { showNotificationBanner } from '@/notifications';
import { NotificationKind } from '@/notifications/types';
import toast from 'react-hot-toast';
import { i18n } from '@/i18n';
import { ensureSponsor } from '@/utils/ensureSponsor';
import { useProjectAccount } from '@/hooks/queries/useProjectAccount';
import {
  AUTO_RESUME_MESSAGE,
  computeSendAt,
  computeCountdownSeconds,
  resolveAutoResumeStatusKey,
  parseResetsAtFromText,
  findNextAccountPoolAccount,
  type AutoResumeStatusView,
} from './autoResumeMath';

const ACCOUNT_POOL_REQUEST_TIMEOUT_MS = 30_000;

/** The active usage-limit notice, derived from the session's messages. */
export interface LimitState {
  /** uuid of the assistant message that carries the limit notice. */
  messageUuid: string;
  /** ISO 8601 quota reset time parsed from the notice text, or null. */
  resetsAt: string | null;
  /** The human-readable limit phrase from the CLI message. */
  message: string;
}

/** Which single action button the banner should offer (mutually exclusive). */
export type AutoResumeAction = 'schedule' | 'cancel' | 'resumeNow';

export interface UseAutoResumeResult {
  /**
   * The effective `autoResumeOnLimit` preference. When on, the hook presses
   * `action` for the user; it never unlocks behavior the manual buttons lack.
   */
  autoResumeEnabled: boolean;
  /** The active limit notice, or null when none is showing. */
  limit: LimitState | null;
  /** The AUTO_RESUME reservation for this session, or null when unscheduled. */
  scheduled: ScheduledMessage | null;
  /** i18n key (relative to the `chat` namespace) for the live status line, or null. */
  statusKey: string | null;
  /** i18n key for account-pool recovery status, or null when no recovery is active. */
  accountPoolStatusKey: string | null;
  /** Whole seconds elapsed while saved-account usage is being checked. */
  accountPoolElapsedSeconds: number | null;
  /** Usage lookup warning or error that stopped account recovery. */
  accountPoolError: string | null;
  /** Seconds left in the post-reset countdown (30…0), or null when not counting. */
  countdownSeconds: number | null;
  /** The button to show, or null when the banner should not render. */
  action: AutoResumeAction | null;
  /** Schedule an auto-resume reservation (sendAt = resetsAt + 30s). */
  schedule: () => void;
  /** Cancel the pending reservation. */
  cancel: () => void;
  /** Send "continue" immediately via the normal chat path (session is alive). */
  resumeNow: () => void;
}

/**
 * The active limit notice for a session, derived from its messages. Scanning
 * from the end: the newest limit assistant message with NO later user message is
 * "active" (a user message after it means the user typed again → auto-cancel,
 * spec 4). Because it reads the persisted message list — not a live
 * LIMIT_REACHED event — the banner survives session re-entry and reloads.
 */
function deriveLimit(messages: LoadedMessageDto[]): LimitState | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.type === LoadedMessageType.User) return null;
    if (m.type === LoadedMessageType.Assistant && !m.isStreaming && m.uuid) {
      const text = getTextContent(m);
      if (isLimitErrorMessage(m)) {
        // Anchor the wall-clock reset ("resets 2:40am") to WHEN the limit message
        // arrived, not "now". Otherwise the parser keeps rolling a past time
        // forward to the next day, so a reset that already happened still reads
        // as a future time → wrong "schedule" instead of "resume now".
        const anchorMs = m.timestamp ? Date.parse(m.timestamp) : NaN;
        const anchor = Number.isNaN(anchorMs) ? new Date() : new Date(anchorMs);
        return { messageUuid: m.uuid, resetsAt: parseResetsAtFromText(text, anchor), message: text };
      }
    }
  }
  return null;
}

/**
 * Session-scoped state + actions for "auto-resume on usage-limit reset" (layer 2
 * webview). The limit notice is derived from the session's MESSAGES (not a live
 * event) so it persists across re-entry.
 *
 * ONE feature, one state machine. `action` is the single source of truth for
 * what may happen next on a limit notice — schedule (reset still ahead) → cancel
 * (reservation pending) → resumeNow (reset already passed). The banner renders
 * that action as a button; the `autoResumeOnLimit` preference presses the very
 * same action on the user's behalf. Auto-resume is therefore the FIRST STEP of
 * the manual flow being automated, never a parallel code path with its own
 * conditions — which is what makes the post-schedule UI and behavior identical
 * whether the reservation was booked by hand or automatically.
 *
 * Sponsor gating is NOT done here: the buttons show for everyone. `schedule`
 * just sends SCHEDULE_MESSAGE — the backend rejects non-sponsors with
 * SPONSOR_REQUIRED and the global IPC interceptor shows the invite toast
 * (pattern A). `resumeNow` sends a plain chat message, which can't be gated by
 * the request itself, so it queries `ensureSponsor()` first (pattern B).
 */
export function useAutoResume(): UseAutoResumeResult {
  const { send, subscribe } = useBridgeContext();
  const { currentSessionId, inputMode } = useSessionContext();
  const { sendMessage, messages, sessionModel } = useChatStreamContext();
  const { settings } = useSettings();
  const { getOverride } = useAutoResumeOverride();
  const { accounts, accountPools, isLoading: accountsLoading } = useAccounts();
  const { accounts: projectAccounts, workingDirectory } = useProjectAccount();

  // Effective preference = session override ?? global default (app setting).
  // Modeled on Cursor's thinking/fast-mode: the global setting seeds each
  // session, but a session can flip it on the fly without touching the global.
  const globalDefault = settings[SettingKey.AUTO_RESUME_ON_LIMIT] ?? false;
  // Anything other than an explicit `false` counts as on, so a settings file
  // written before this key existed still shows the countdown banner.
  const bannerEnabled = settings[SettingKey.NOTIFICATION_BANNER] !== false;
  const autoResumeEnabled = getOverride(currentSessionId) ?? globalDefault;

  // Reservations come from ScheduledMessagesContext — the SAME list the
  // "예약된 메시지" panel renders. Keeping a second private copy here (its own
  // GET_SCHEDULED_MESSAGES + SCHEDULED_MESSAGE_UPDATED subscription) let the
  // banner and the panel drift apart; one list means the reservation an
  // auto-resume creates is, by construction, the reservation the panel lists.
  const { reservations, isLoading: reservationsLoading, hasError: reservationsError } = useScheduledMessages();
  const [status, setStatus] = useState<AutoResumeStatusView | null>(null);
  const [accountPoolStatusKey, setAccountPoolStatusKey] = useState<string | null>(null);
  const [accountPoolElapsedSeconds, setAccountPoolElapsedSeconds] = useState<number | null>(null);
  const [accountPoolError, setAccountPoolError] = useState<string | null>(null);
  const [storedRecovery, setRecovery] = useState<AccountPoolRecovery | null>(null);
  const recoverySessionRef = useRef(currentSessionId);
  const recovery = recoverySessionRef.current === currentSessionId ? storedRecovery : null;
  const [accountPoolFallbackUuid, setAccountPoolFallbackUuid] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // The active limit notice, derived from the persisted message list.
  const [resolvedUuid, setResolvedUuid] = useState<string | null>(null);
  const rawLimit = useMemo(() => deriveLimit(messages), [messages]);
  // Once the gate delivers the resume (PROCEEDING), mark that limit resolved so
  // the whole banner clears. Normally the delivered `continue` message clears the
  // limit on its own, but if it never lands (e.g. a dead session process) the
  // "재개하는 중" status must not linger.
  const limit = rawLimit && rawLimit.messageUuid === resolvedUuid ? null : rawLimit;
  const resumeResetsAt = useMemo(() => {
    const candidates = [limit?.resetsAt, recovery?.resetsAt]
      .filter((at): at is string => !!at && Number.isFinite(Date.parse(at)));
    return candidates.length ? new Date(Math.max(...candidates.map(Date.parse))).toISOString() : null;
  }, [limit?.resetsAt, recovery?.resetsAt]);
  const limitRef = useRef(limit);
  limitRef.current = limit;

  // The AUTO_RESUME reservation for this session (at most one is expected).
  const scheduled = useMemo(
    () => reservations.find((s) => s.sessionId === currentSessionId && s.kind === ScheduledMessageKind.AUTO_RESUME) ?? null,
    [reservations, currentSessionId],
  );

  const handledAccountPoolLimitRef = useRef<string | null>(null);
  const sessionVisitRef = useRef({ sessionId: currentSessionId });
  if (sessionVisitRef.current.sessionId !== currentSessionId) {
    sessionVisitRef.current = { sessionId: currentSessionId };
  }

  // ── Reset status state when the active session changes ──────────────────────
  // The reservation list resets itself in ScheduledMessagesContext.
  useEffect(() => {
    handledAccountPoolLimitRef.current = null;
    setStatus(null);
    setAccountPoolStatusKey(null);
    setAccountPoolElapsedSeconds(null);
    setAccountPoolError(null);
    setAccountPoolFallbackUuid(null);
    setRecovery(null);
    setResolvedUuid(null);
  }, [currentSessionId]);

  // ── Subscriptions (filtered to the current session) ─────────────────────────
  useEffect(() => {
    if (!currentSessionId) return;

    const unsubStatus = subscribe(MessageType.AUTO_RESUME_STATUS, (message) => {
      const p = message.payload as
        | { sessionId?: string; phase?: AutoResumeStatusView['phase']; error?: string; errorKind?: string }
        | undefined;
      if (!p || p.sessionId !== currentSessionId || !p.phase) return;
      setStatus({ phase: p.phase, error: p.error, errorKind: p.errorKind });
      if (p.phase === AutoResumeStatusPhase.PROCEEDING) {
        setResolvedUuid(limitRef.current?.messageUuid ?? null);
      }
    });

    return unsubStatus;
  }, [currentSessionId, subscribe]);

  // ── Actions ─────────────────────────────────────────────────────────────────
  // Pattern A: just send. The backend gates sponsorship and the global IPC
  // interceptor shows the invite toast on SPONSOR_REQUIRED.
  const schedule = useCallback(() => {
    if (!currentSessionId) return;
    const sendAt = computeSendAt(resumeResetsAt);
    if (!sendAt) return;
    void send(MessageType.SCHEDULE_MESSAGE, {
      sessionId: currentSessionId,
      sendAt,
      message: AUTO_RESUME_MESSAGE,
      kind: ScheduledMessageKind.AUTO_RESUME,
      model: sessionModel ?? undefined,
    })
      .then(() => {
        toast.success(i18n.t('chat:autoResume.scheduledToast'));
      })
      .catch(() => {
        /* sponsor gate (and any other failure) handled by the IPC interceptor */
      });
  }, [currentSessionId, resumeResetsAt, sessionModel, send]);

  const cancelReservation = useCallback(
    (notify: boolean) => {
      if (!currentSessionId || !scheduled) return;
      void send(MessageType.CANCEL_SCHEDULED_MESSAGE, {
        sessionId: currentSessionId,
        id: scheduled.id,
      })
        .then(() => {
          // Only the explicit "실행취소" button toasts; the silent auto-cancel
          // (user typed again after the limit) stays quiet.
          if (notify) toast(i18n.t('chat:autoResume.canceledToast'));
        })
        .catch(() => {
          /* best-effort */
        });
    },
    [currentSessionId, scheduled, send],
  );
  const cancel = useCallback(() => cancelReservation(true), [cancelReservation]);

  // Pattern B: a plain chat message can't be gated by the request, so query
  // sponsorship first; ensureSponsor shows the invite toast on failure.
  const resumeNow = useCallback(async () => {
    if (!(await ensureSponsor(SponsorGate.AutoResume, SponsorGateSurface.UsageLimit))) return;
    setStatus(null);
    // A project's own switch is already stored; only a global one is re-established at delivery.
    if (recovery?.accountId && !recovery.project) sendMessage(AUTO_RESUME_MESSAGE, inputMode, undefined, undefined, recovery.accountId);
    else sendMessage(AUTO_RESUME_MESSAGE, inputMode);
  }, [sendMessage, inputMode, recovery?.accountId, recovery?.project]);

  const accountPoolCandidate = useMemo(
    () => {
      if (limit?.messageUuid === accountPoolFallbackUuid) return null;
      // A project with a list of its own rotates within it; the global pools do not apply (#766).
      if (projectAccounts.entries.length > 0) {
        return projectAccounts.entries.find((entry) => entry.ready && entry.name !== projectAccounts.selected) ?? null;
      }
      return findNextAccountPoolAccount(accounts, accountPools);
    },
    [accounts, accountPools, projectAccounts, limit?.messageUuid, accountPoolFallbackUuid],
  );
  useEffect(() => {
    if (reservationsError || reservationsLoading || accountsLoading || !limit || !currentSessionId || (!accountPoolCandidate && !recovery?.awaitingLimit) || scheduled) return;
    const visit = sessionVisitRef.current;
    const attemptKey = `${currentSessionId}:${limit.messageUuid}`;
    if (handledAccountPoolLimitRef.current === attemptKey) return;
    handledAccountPoolLimitRef.current = attemptKey;
    setAccountPoolStatusKey('autoResume.accountPool.checkingUsage');
    setAccountPoolElapsedSeconds(0);
    setAccountPoolError(null);
    void send<AccountPoolRecoveryResult>(MessageType.PREPARE_ACCOUNT_POOL_RECOVERY, {
      sessionId: currentSessionId,
      sourceMessageUuid: limit.messageUuid,
      model: sessionModel ?? undefined,
      workingDir: workingDirectory ?? undefined,
    }, { timeout: ACCOUNT_POOL_REQUEST_TIMEOUT_MS }).then(result => {
      // Never send the previous session's continuation into the tab navigated to.
      if (sessionVisitRef.current !== visit || limitRef.current?.messageUuid !== limit.messageUuid) return;
      recoverySessionRef.current = currentSessionId;
      setRecovery(result.recovery);
      if (result.recovery?.usageLookupFailed) setAccountPoolError(i18n.t('chat:autoResume.accountPool.usageLookupFailed'));
      setAccountPoolStatusKey(null);
      setAccountPoolElapsedSeconds(null);
      if (result.canceled) {
        setResolvedUuid(limit.messageUuid);
        return;
      }
      if (result.continueInSession) {
        setResolvedUuid(limit.messageUuid);
        sendMessage(buildAccountSwitchContinueReminder(), inputMode, undefined, undefined,
          result.recovery?.project ? undefined : result.recovery?.accountId);
      } else if (!result.recovery?.awaitingLimit) {
        setAccountPoolFallbackUuid(limit.messageUuid);
      } else {
        // Another tab owns the one continuation; wait for its real CLI response.
        setResolvedUuid(limit.messageUuid);
      }
    }).catch(error => {
      if (sessionVisitRef.current !== visit || limitRef.current?.messageUuid !== limit.messageUuid) return;
      setAccountPoolStatusKey(null);
      setAccountPoolElapsedSeconds(null);
      setAccountPoolError(error instanceof Error ? error.message : String(error));
    });
  }, [reservationsError, reservationsLoading, accountsLoading, limit, currentSessionId, accountPoolCandidate, scheduled, send, sessionModel, sendMessage, inputMode, recovery?.awaitingLimit, workingDirectory]);

  useEffect(() => {
    if (accountPoolStatusKey !== 'autoResume.accountPool.checkingUsage') return;
    const startedAt = Date.now();
    const updateElapsed = () => setAccountPoolElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    updateElapsed();
    const id = window.setInterval(updateElapsed, 250);
    return () => window.clearInterval(id);
  }, [accountPoolStatusKey]);

  // ── Auto-cancel a reservation when the limit is no longer active ─────────────
  // deriveLimit already drops `limit` once the user types again; when that
  // happens with a reservation still pending, cancel it (spec 4).
  useEffect(() => {
    // During reload the reservation can arrive before the transcript. An empty
    // message list is not evidence that the user cleared the limit.
    if (!reservationsError && !reservationsLoading && messages.length > 0 && !rawLimit && scheduled) cancelReservation(false);
  }, [reservationsError, reservationsLoading, messages, rawLimit, scheduled, cancelReservation]);

  // ── Countdown tick + one-shot banner at reset ──────────────────────────────
  const resetsAtMs = useMemo(
    () => (scheduled ? Date.parse(scheduled.sendAt) - 30_000 : NaN),
    [scheduled],
  );
  const countdownSeconds =
    scheduled && !Number.isNaN(resetsAtMs) ? computeCountdownSeconds(resetsAtMs, nowMs) : null;

  // Tick every second while a limit banner is shown, so BOTH the countdown and
  // the schedule→resumeNow transition (once the reset time passes) stay live —
  // action is memoized, so without a re-render it would never re-check the time.
  useEffect(() => {
    if (!limit) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [limit]);

  const notifiedRef = useRef(false);
  useEffect(() => {
    if (!scheduled) {
      notifiedRef.current = false;
      return;
    }
    if (countdownSeconds !== null && !notifiedRef.current) {
      notifiedRef.current = true;
      // Banner only, and only if the user left banners on. This one has never
      // carried a sound: it announces something that is about to start rather
      // than a turn that just ended, and it arrives while the user is by
      // definition not being waited on.
      if (bannerEnabled) {
        showNotificationBanner(NotificationKind.AUTO_RESUME_COUNTDOWN, { sessionTitle: null });
      }
    }
  }, [scheduled, countdownSeconds, bannerEnabled]);

  const action: AutoResumeAction | null = useMemo(() => {
    // The button shows for everyone; sponsor gating happens on click (see
    // schedule/resumeNow). Hidden only when there is no limit, or once the gate
    // is delivering the resume (PROCEEDING) so it never lingers as "재개하기".
    if (!limit) return null;
    if (status?.phase === AutoResumeStatusPhase.PROCEEDING) return null;
    if (scheduled) return 'cancel';
    // An empty registry while loading is not evidence that no pool exists.
    if (accountsLoading || reservationsLoading || reservationsError) return null;
    if (accountPoolCandidate || recovery?.awaitingLimit) return null;
    if (accountPoolStatusKey === 'autoResume.accountPool.checkingUsage') return null;
    if (resumeResetsAt && Date.parse(resumeResetsAt) > nowMs) return 'schedule';
    return 'resumeNow';
  }, [reservationsError, reservationsLoading, accountsLoading, limit, scheduled, status, accountPoolCandidate, accountPoolStatusKey, nowMs, recovery?.awaitingLimit, resumeResetsAt]);

  // ── Auto-resume = "press the button for the user" ────────────────────────────
  // Turning the preference on does NOT switch to a second, parallel feature: the
  // manual flow (schedule → scheduled → resume) IS the feature, and auto-resume
  // only automates its FIRST step — the click. So this effect deliberately drives
  // whatever `action` currently offers instead of re-deriving its own conditions:
  //   'schedule'  → the reset is still ahead → book the reservation
  //   'resumeNow' → the reset already passed (e.g. the user reopened the session
  //                 after the reset) → resume immediately
  // Re-deriving the conditions here is what previously made the two paths differ:
  // the old guard bailed out when the reset had already passed, so auto-resume
  // did nothing at all in exactly the case where the manual button offered
  // "resume now". Everything after the click (countdown, cancel, gate, status)
  // is shared by construction, because both paths call the same actions.
  //
  // Non-sponsors can't turn the preference on (its toggles are sponsor-gated), so
  // this normally only runs for sponsors; if it somehow runs for a non-sponsor,
  // schedule() is rejected by the backend (the interceptor shows the invite) and
  // resumeNow() pre-checks via ensureSponsor.
  // Keep cancellation and one-shot actions scoped to the session across visits.
  // A loading/other-session list is not evidence that a reservation disappeared.
  const autoActedForRef = useRef(new Map<string, string>());
  const lastScheduledRef = useRef(new Map<string, string>());
  const canceledLimitRef = useRef(new Set<string>());
  useEffect(() => {
    if (!currentSessionId || reservationsLoading || reservationsError) return;
    const previousLimit = lastScheduledRef.current.get(currentSessionId);
    if (scheduled) {
      if (limit) lastScheduledRef.current.set(currentSessionId, limit.messageUuid);
    } else if (previousLimit) {
      lastScheduledRef.current.delete(currentSessionId);
      canceledLimitRef.current.add(`${currentSessionId}:${previousLimit}`);
    }
    if (!limit || !autoResumeEnabled || canceledLimitRef.current.has(`${currentSessionId}:${limit.messageUuid}`)) return;
    if (accountPoolCandidate) return;
    if (action !== 'schedule' && action !== 'resumeNow') return;
    const guardKey = `${limit.messageUuid}:${limit.resetsAt ?? 'none'}:${action}`;
    if (autoActedForRef.current.get(currentSessionId) === guardKey) return;
    autoActedForRef.current.set(currentSessionId, guardKey);
    if (action === 'schedule') schedule();
    else void resumeNow();
  }, [currentSessionId, reservationsError, reservationsLoading, scheduled, limit, autoResumeEnabled, accountPoolCandidate, action, schedule, resumeNow]);

  const statusKey = resolveAutoResumeStatusKey(status);

  return {
    autoResumeEnabled,
    limit,
    scheduled,
    statusKey,
    accountPoolStatusKey,
    accountPoolElapsedSeconds,
    accountPoolError,
    countdownSeconds,
    action,
    schedule,
    cancel,
    resumeNow,
  };
}

/** Invisible user entry that asks the newly authenticated CLI to resume the interrupted turn. */
export function buildAccountSwitchContinueReminder(): string {
  return ACCOUNT_POOL_CONTINUE_REMINDER;
}
