import { getPendingReplies, removePendingReply, replacePendingReplies, subscribePendingReplies, takeSendRequest, updatePendingReply } from '@/utils/composerReplies';
import { getPendingElements, pngFromBase64, removePendingElement, replacePendingElements, subscribeComposerElements, subscribeComposerFiles, subscribeComposerImages, subscribePendingElements } from '@/utils/composerElements';
import toast from 'react-hot-toast';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, KeyboardEvent, useState, useSyncExternalStore, type ClipboardEvent as ReactClipboardEvent, type DragEvent as ReactDragEvent } from 'react';
import { CommandPalettePanel } from '@/commandPalette/ui/CommandPalettePanel';
import { useCommandPalette } from '@/commandPalette/hooks/useCommandPalette';
import { PanelSectionId, PanelItemType, CommandItem } from '@/types/commandPalette';
import { InputModeTag } from '../ChatInput/InputModeTag';
import { ModeSelectPanel } from '../ChatInput/ModeSelectPanel';
import { ScheduleSendPopover } from '../ChatInput/ScheduleSendPopover';
import { NextGenSendButton } from './NextGenSendButton';
import { useFittingPlaceholder } from './useFittingPlaceholder';
import { useComposerInUse } from './useComposerInUse';
import { NextGenInputFrame } from './NextGenInputFrame';
import { EffortSuffix } from './EffortSuffix';
import { modeMenuOrder, nextModeInMenu } from './modeMenuOrder';
import { resolveConfiguredInputMode } from '@/types/chatInput';
import { NextGenMicIcon } from './NextGenMicIcon';
import { InputColumn } from '../ChatInput/InputColumn';
import { MicButton } from '../ChatInput/MicButton';
import { useDictationContext } from '../ChatInput/DictationProvider';
import { useNavigateToLogin } from '@/hooks';
import { useOnWindowFocus } from '@/hooks/useOnWindowFocus';
import { ComposerFocusPolicy } from '../ChatInput/composerFocusPolicy';
import { useConfirmDialog } from '@/components/ConfirmDialog/useConfirmDialog';
import { useChatInputFocus } from '../../../contexts/ChatInputFocusContext';
import { useInputHistory } from '../ChatInput/hooks/useInputHistory';
import { SendListContext } from '../SendListContext';
import { useSessionContext, type SessionHandoff } from '@/contexts/SessionContext';
import { useChatStreamContext } from '@/contexts/ChatStreamContext';
import { useChatInputState } from '@/contexts/ChatInputStateContext';
import { useBackgroundTaskActions } from '@/hooks/useBackgroundTaskActions';
import { useSendToSession } from '@/hooks/useSendToAgent';
import { EscapeStreak } from '../ChatInput/hooks/escapeStreak';
import { useBridgeContext } from '@/contexts/BridgeContext';
import { ImageAttachSource, SessionState } from '@/types';
import { ImageAttachment } from '@/types/attachment';
import { dropNeedsIdePath, isInlineImageType, useAttachments } from '../ChatInput/hooks/useAttachments';
import { readDroppedEntries } from '../ChatInput/hooks/droppedFiles';
import { isJetBrains } from '@/config/environment';

/**
 * How long a delivery of paths from the IDE still counts for a drop whose flush has just
 * been answered. Generous because the IDE's Swing layer may deliver the same drop a moment
 * before or after the page's own drop event.
 */
const NATIVE_ENTRIES_FRESH_MS = 1500;
import { useHostClipboardPaste } from '../ChatInput/hooks/useHostClipboardPaste';
import { clipboardCarriesFile, clipboardCarriesFileForHost } from '../ChatInput/clipboardCarriesFile';
import { clipboardIsEmpty } from '../ChatInput/clipboardIsEmpty';
import { takeMiddleClickPaste } from '@/utils/middleClickPaste';
import { AttachmentPreview } from '../ChatInput/AttachmentPreview';
import { ContextWindowTag } from '../ChatInput/ContextWindowTag';
import { IdeSelectionTag } from '../ChatInput/IdeSelectionTag';
import { ModelTag } from '../ChatInput/ModelTag';
import { DragOverlay } from '../ChatInput/DragOverlay';
import { AttachMenu } from '../ChatInput/AttachMenu';
import { ModelSwitchOverlay, SWITCH_MODEL_EVENT } from '@/pages/ChatPage/ModelSwitchOverlay';
import { EFFORT_CYCLE_EVENT } from '@/commandPalette/sections/model/EffortItem';
import { THINKING_TOGGLE_EVENT } from '@/commandPalette/sections/model/ThinkingItem';
import { OPEN_SESSION_DROPDOWN_EVENT, OPEN_SCHEDULE_SEND_EVENT } from '@/commandPalette/sections/context/items';
import { useClaudeSettings } from '@/contexts/ClaudeSettingsContext';
import { useSettings } from '@/contexts/SettingsContext';
import { displayShortcut } from '@/utils/shortcut';
import type { PromptCategory, ScopedPrompt } from '@/types/prompt';
import { useEffort } from '@/hooks/useEffort';
import { followUpPlaceholder, returnSymbol } from '../ChatInput/followUpPlaceholder';
import { useMention } from '../ChatInput/hooks/useMention';
import { usePromptLibrary } from '../ChatInput/hooks/usePromptLibrary';
import { useAgentMention, type AgentRecipient } from '../ChatInput/hooks/useAgentMention';
import { AgentMentionDropdown } from '../ChatInput/AgentMentionDropdown';
import { usePromptVariableFill } from '../ChatInput/hooks/usePromptVariableFill';
import { PromptVariablesModal } from '@/components/PromptVariablesModal';
import { useEditorContext } from '@/hooks/useEditorContext';
import { MentionDropdown } from '../ChatInput/MentionDropdown';
import { escapeMayInterrupt } from '@/utils/escapeMayInterrupt';
import { PromptDropdown } from '../ChatInput/PromptDropdown';
import {
  OPEN_PROMPT_LIBRARY_EVENT,
  PROMPT_EDIT_CLOSED_EVENT,
  INSERT_PROMPT_EVENT,
  type OpenPromptLibraryDetail,
  type InsertPromptDetail,
} from '@/commandPalette/sections/context/items';
import { replaceRangeWithText } from '../ChatInput/RichInput/replaceRangeWithText';
import { AcceptSuggestionButton } from '../ChatInput/suggestion/AcceptSuggestionButton';
import { useChatInputSuggestions } from '../ChatInput/suggestion/useChatInputSuggestions';
import { typedKeys } from '@/commandPalette/typedKeys';
import {
  wrapChipForTranscript,
} from '../ChatInput/sessionMentionTag';
import { isMobile, isBrowser } from '@/config/environment';
import { featureDocUrl } from '@/config/app';
import {
  composerBindings,
  composerKeyAction,
  sendKeyLabel,
  ComposerKeyAction,
} from '@/utils/composerShortcut';
import { FollowUpBehavior, SessionActivity, resolveFollowUpBehavior } from '@/shared';
import { useSessionActivity } from '@/hooks/useSessionActivity';
import { ArrowMove, caretLength, historyArrow, readCaret } from '../ChatInput/historyArrow';
import { HistoryNotice } from '../ChatInput/HistoryNotice';
import { HistoryModal } from '../ChatInput/HistoryModal';
import { LiveText } from '../ChatInput/draft/liveText';
import { useComposerDraft } from '../ChatInput/draft/useComposerDraft';
import { composerDraftStore } from '../ChatInput/draft/composerDraftStore';
import { attachmentsOf, contentOfComposer, elementsOf } from '../ChatInput/draft/composerContent';
import { useLocation } from 'react-router-dom';
import type { ComposerContent } from '@/shared';
import { basename } from '../ChatInput/basename';
import {
  findChipRange,
  caretAfterArrow,
  caretPushedOutOfChip,
  backspaceRange,
  deleteRange,
} from '../ChatInput/recipientChipCaret';
import { RichInput } from '../ChatInput/RichInput';
import { useIMEComposition } from '../ChatInput/RichInput/useIMEComposition';
import { insertNewlineAtCursor } from '../ChatInput/RichInput/insertNewlineAtCursor';
import { TelemetryConsentBanner } from '../TelemetryConsentBanner';
import { InputBanner } from '../InputBanner';
import { QueuedMessagesStack } from '../ChatInput/QueuedMessagesStack';
import { runningActivity } from '../transcript/streamingActivity';
import { AnnouncementInputBannerSlot } from '@/components/Announcements/placements';
import {
  useTelemetryConsent,
  ConsentStatus,
  ConsentSource,
  ConsentBannerAction,
} from '@/hooks/useTelemetryConsent';
import { getCaretOffset, setCaretOffset, CaretDirection } from '@/utils/domSelection';
import { MessageType } from '@/shared';
import { useOnboarding } from '@/contexts/OnboardingContext';
import { useTranslation } from '@/i18n';

interface NativeDropEntry {
  path: string;
  type: 'file' | 'folder';
}

interface ChatInputProps {
  /**
   * A permission card waits under the conversation. When a call of the running turn is the one it holds, a message
   * sent now could not be picked up before the card is answered: it is held in the view, as the desktop app does,
   * drawn in the conversation under the card and sent when the card is answered. It never goes into the queue above the composer.
   */
  cardWaiting?: boolean;
  /**
   * A question card is waiting for its answer, and a message typed here is the answer to it (the desktop app's way):
   * the message goes to the CLI first, then the question is closed as one the person did not answer in the card but in
   * the chat, so that the CLI reads the message together with the end of the question and does not ask again.
   */
  onQuestionReplied?: () => void;
}

/**
 * The composer of the next-gen chat: every view but Classic (see `useTranscriptViewMode`). The classic chat keeps
 * `ChatInput`.
 *
 * It is `ChatInput` drawn after the desktop app's composer (#771): the same behaviour, a different look. The hooks it
 * runs and most parts it draws are still `ChatInput`'s own, restyled by `nextGenChatInput.css`; only the frame, the
 * send button and the effort beside the model's name are its own. A change to how the composer behaves belongs in
 * both components.
 */
export function NextGenChatInput({ cardWaiting = false, onQuestionReplied }: ChatInputProps = {}) {
  const { t } = useTranslation('chat');
  // The library's own strings live in the common namespace, and the delete
  // question must read the same here as it does inside the library.
  const { t: tCommon } = useTranslation('common');
  const { textareaRef } = useChatInputFocus();
  const { currentSessionId, sessionState, workingDirectory, inputMode: mode, setInputMode, availableModes, autoFallbackNotice, dismissAutoFallback } = useSessionContext();
  // Shift+Tab goes through the modes in the order the menu lists them. A pick like any other, so it takes that path.
  const cycleMode = useCallback(() => setInputMode(nextModeInMenu(mode, availableModes)), [setInputMode, mode, availableModes]);
  const chatStream = useChatStreamContext();
  const onboarding = useOnboarding();
  const { handleSubmit: onSubmit, isStreaming, stop: onStop, queuedMessages, cancelQueuedMessage, mergeQueuedMessages, moveQueuedMessage, steerQueuedMessage } = chatStream;
  const queueWhileWaiting = cardWaiting && runningActivity(chatStream.messages) !== null;
  const { input: value, setInput: onChange, setComposerHasContent } = useChatInputState();
  const sends = useContext(SendListContext);
  const { navigateUp, navigateDown, contentOf, recall, resetHistory, slot: historySlot, position: historyPosition, isGuarded, disarmGuard } = useInputHistory({ workingDirectory, sessionId: currentSessionId, sends });
  /** Where the caret goes once a recalled text is in the box. A new object for every recall. */
  const [caretRequest, setCaretRequest] = useState<{ at: 'start' | 'end' } | null>(null);
  // Runs after the editor has written the text into the page, which also moves the caret: the request wins.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (el && caretRequest) setCaretOffset(el, caretRequest.at === 'start' ? 0 : caretLength(el));
  }, [caretRequest, textareaRef]);
  // The recording itself belongs to DictationProvider, which sits above this
  // component: a recording has to outlive the composer, because an approval
  // prompt takes this slot and unmounts it mid-sentence (issue #409). What is
  // left here is drawing the session — the button, the level, the interim text,
  // and the failure banner.
  const {
    dictation,
    startDictation,
    voiceEnabled,
    voiceShortcut,
    unavailable: dictationUnavailable,
    installKit,
    installingKit,
  } = useDictationContext();
  // Dictation can fail for want of a Claude account login, and the way to get
  // one is the login page the top auth banner already leads to.
  const navigateToLogin = useNavigateToLogin();
  const { confirmDialog, confirm } = useConfirmDialog();

  const bridge = useBridgeContext();
  const { subscribe } = bridge;
  // Known path tokens (e.g. `src/file.ts#L10-L25`) inserted via Alt+K /
  // EDITOR_CONTEXT, highlighted as chips in the composer. Reset on submit and
  // session switch (where `value` returns to '').
  const [pathTokens, setPathTokens] = useState<string[]>([]);
  // Elements picked in the Browser pane, shown as chips in the attachment row.
  const pageElements = useSyncExternalStore(subscribePendingElements, getPendingElements);
  // Replies and excerpts taken from text selected in the chat, shown as cards in the attachment row.
  const pendingReplies = useSyncExternalStore(subscribePendingReplies, getPendingReplies);

  const {
    attachments,
    uploads,
    addImageAttachment,
    addFileAttachment,
    addFolderAttachment,
    removeAttachment,
    reorderAttachments,
    cancelUpload,
    clearAttachments,
    restoreAttachments,
    replaceAttachments,
    error: attachmentError,
    isDragOver,
    handlePaste,
    handleDrop,
    setIsDragOver,
  } = useAttachments();
  const pasteFromHost = useHostClipboardPaste({ workingDirectory, addImageAttachment });

  const {
    settings: claudeSettings,
    updateSetting: updateClaudeSetting,
  } = useClaudeSettings();
  // useCtrlEnterToSend + focusInputOnEditorContext migrated to the app settings.
  const { settings: appSettings } = useSettings();
  // While a turn runs, every view names both keys, as the desktop app does.
  const followUpKeys = followUpPlaceholder(t, appSettings);

  const { cycle: cycleEffort } = useEffort();
  const [showModelSwitch, setShowModelSwitch] = useState(false);
  const [modelSwitchQuery, setModelSwitchQuery] = useState<string | null>(null);
  const [showModePanel, setShowModePanel] = useState(false);
  const modePanelRef = useRef<HTMLDivElement>(null);
  const [showSchedulePopover, setShowSchedulePopover] = useState(false);

  // 모드 선택 패널: 바깥 클릭 / Esc 로 닫는다.
  useEffect(() => {
    if (!showModePanel) return;
    const onDocClick = (e: globalThis.MouseEvent) => {
      if (modePanelRef.current && !modePanelRef.current.contains(e.target as Node)) {
        setShowModePanel(false);
      }
    };
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setShowModePanel(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [showModePanel]);
  // 텔레메트리 동의: profile 상태가 미응답(PENDING)일 때만 배너 노출. X 닫기는 이 세션에서만
  // 숨기고(consentDismissed), 새 세션 전환 시 다시 노출한다. 수락/거절하면 status가 바뀌어 영영 숨는다.
  const {
    status: consentStatus,
    accept: acceptConsent,
    deny: denyConsent,
    trackBanner: trackConsentBanner,
  } = useTelemetryConsent();
  const [consentDismissed, setConsentDismissed] = useState(false);
  // 배너를 띄울지는 이 한 줄에서만 정한다. 렌더와 노출 보고가 각자 조건을 들고 있으면
  // 한쪽만 고쳐졌을 때 "노출은 기록되는데 화면엔 없는" 상태로 조용히 갈라진다.
  const showConsentBanner = consentStatus === ConsentStatus.PENDING && !consentDismissed;

  // 노출 보고. 세션을 바꾸면 배너가 다시 떠 여러 번 발동하지만, 중복은 백엔드가 프로세스
  // 단위로 억제한다(동의율의 분모가 같은 설치의 반복으로 부풀지 않게).
  useEffect(() => {
    if (showConsentBanner) trackConsentBanner(ConsentBannerAction.SHOW);
  }, [showConsentBanner, trackConsentBanner]);

  // When the IDE last handed this panel the paths of a drop. A drop's flush is answered
  // with "nothing came" by looking here, not by counting: the IDE's Swing layer can deliver
  // the same drop before the page's own drop event, and that still counts as delivered.
  const lastNativeEntriesAt = useRef(0);
  // The drop listener below is installed once; it reads the current translator from here
  // instead of being torn down and re-installed whenever the language changes.
  const tRef = useRef(t);
  tRef.current = t;

  // Native (IDE/Swing) drag-and-drop bridge: Kotlin → Node backend → IPC NATIVE_DROP_ENTRIES.
  // Currently unused (CefDragHandler forwards drops to the page as HTML5 events instead),
  // but kept as a fallback path for sources that don't surface paths in dataTransfer.
  useEffect(() => {
    return subscribe(MessageType.NATIVE_DROP_ENTRIES, (message) => {
      const entries = (message.payload?.entries as NativeDropEntry[] | undefined) ?? [];
      if (entries.length > 0) lastNativeEntriesAt.current = Date.now();
      for (const entry of entries) {
        if (!entry.path) continue;
        if (entry.type === 'folder') {
          addFolderAttachment(entry.path, basename(entry.path));
        } else {
          addFileAttachment(entry.path, basename(entry.path));
        }
      }
    });
  }, [subscribe, addFileAttachment, addFolderAttachment]);

  // The IDE saw a drop but could not read any file out of it. Say so: the drop would
  // otherwise end with no chip and no message, and nothing tells the person why.
  useEffect(() => {
    return subscribe(MessageType.NATIVE_DROP_FAILED, () => {
      toast.error(t('chatInput.attachments.errors.dropNotReadable'));
    });
  }, [subscribe, t]);

  // Catch native file drops anywhere in the JCEF surface, not just the chat input box.
  // The Kotlin CefDragHandler returns false so CEF forwards the drag as HTML5 events;
  // without window-level dragover/drop preventDefault, CEF's default action navigates
  // the tab to `file://...` (which the popup blocker rewrites to about:blank#blocked).
  // On drop we also fire NATIVE_DROP_FLUSH so the backend releases the OS paths that
  // CefDragHandler stashed at drag-enter — the page's dataTransfer can't carry them.
  useEffect(() => {
    const isFileDrag = (e: DragEvent) =>
      !!e.dataTransfer && (
        e.dataTransfer.types.includes('Files') ||
        e.dataTransfer.types.includes('text/uri-list')
      );
    const handleWindowDragOver = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      // Always reflect drag state on the composer chrome, even when the user hovers
      // over the message list or another non-input region of the panel.
      setIsDragOver(true);
    };
    const handleWindowDragLeave = (e: DragEvent) => {
      // dragleave fires when leaving any child element too; relatedTarget=null is
      // the OS signal for the cursor actually leaving the window.
      if (!e.relatedTarget) setIsDragOver(false);
    };
    const handleWindowDrop = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setIsDragOver(false);
      // Read before anything yields: the browser empties the DataTransfer as soon as this
      // handler returns. In the IDE a file or folder (anything but a picture the model reads
      // inline) becomes a chip only when the IDE hands its path over.
      const needsIdePath = isJetBrains() && !!e.dataTransfer && dropNeedsIdePath(readDroppedEntries(e.dataTransfer));
      // Image drops are handled here; file/folder paths are released by NATIVE_DROP_FLUSH.
      handleDrop(e as unknown as ReactDragEvent);
      void bridge.send(MessageType.NATIVE_DROP_FLUSH, {}).then(() => {
        // The backend sends the entries BEFORE it acknowledges the flush, so by now the paths
        // have either arrived or are not coming. None coming would end the drop with no chip
        // and no message: the IDE never read a file out of what was dragged.
        if (needsIdePath && Date.now() - lastNativeEntriesAt.current > NATIVE_ENTRIES_FRESH_MS) {
          toast.error(tRef.current('chatInput.attachments.errors.dropNotReadable'));
        }
      }).catch(() => { /* a lost connection says so elsewhere */ });
    };
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragleave', handleWindowDragLeave);
    window.addEventListener('drop', handleWindowDrop);
    return () => {
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragleave', handleWindowDragLeave);
      window.removeEventListener('drop', handleWindowDrop);
    };
  }, [handleDrop, bridge, setIsDragOver]);

  // 커맨드 팔레트 "Schedule a message" 항목 연동: 예약 전송 팝오버를 연다.
  // 열기는 누구나 가능하고, 후원자 게이트는 팝오버 제출 시점에 걸린다.
  useEffect(() => {
    const handleOpenSchedule = () => setShowSchedulePopover(true);
    window.addEventListener(OPEN_SCHEDULE_SEND_EVENT, handleOpenSchedule);
    return () => window.removeEventListener(OPEN_SCHEDULE_SEND_EVENT, handleOpenSchedule);
  }, []);

  // 커맨드 팔레트 "Resume conversation" 항목 연동: 입력창의 `/resume` 텍스트를 비운다.
  // (드롭다운 열기·포커스는 SessionDropdown이 같은 이벤트를 수신해 처리한다.)
  useEffect(() => {
    const handleResumeFromPalette = () => onChange('');
    window.addEventListener(OPEN_SESSION_DROPDOWN_EVENT, handleResumeFromPalette);
    return () => window.removeEventListener(OPEN_SESSION_DROPDOWN_EVENT, handleResumeFromPalette);
  }, [onChange]);

  // 커맨드 팔레트 "Switch model..." 항목 + "/model [name]" 슬래시 연동.
  // "/model sonnet"은 detail.query로 이름을 실어 보내 오버레이가 즉시 전환한다.
  useEffect(() => {
    const handler = (e: Event) => {
      const query = (e as CustomEvent<{ query?: string }>).detail?.query;
      setModelSwitchQuery(typeof query === 'string' ? query : null);
      setShowModelSwitch(true);
    };
    window.addEventListener(SWITCH_MODEL_EVENT, handler);
    return () => window.removeEventListener(SWITCH_MODEL_EVENT, handler);
  }, []);

  // 커맨드 팔레트 "Effort" 항목 연동: 클릭 시 레벨 순환
  useEffect(() => {
    const handler = () => cycleEffort();
    window.addEventListener(EFFORT_CYCLE_EVENT, handler);
    return () => window.removeEventListener(EFFORT_CYCLE_EVENT, handler);
  }, [cycleEffort]);

  // 커맨드 팔레트 "Thinking" 항목 연동: 라벨 클릭 시 토글
  useEffect(() => {
    const handler = () => {
      const current = claudeSettings.alwaysThinkingEnabled ?? true;
      void updateClaudeSetting('alwaysThinkingEnabled', !current);
    };
    window.addEventListener(THINKING_TOGGLE_EVENT, handler);
    return () => window.removeEventListener(THINKING_TOGGLE_EVENT, handler);
  }, [claudeSettings.alwaysThinkingEnabled, updateClaudeSetting]);

  /**
   * Nothing typed here could go anywhere yet.
   *
   * The onboarding card is one of the three, and it is in here rather than left
   * to the dimming the chat screen paints over this box. Dimming stops the
   * mouse and nothing else: the caret can still be in the box from before, Tab
   * still reaches it, and what is typed still lands. Off means off, so it goes
   * through the same switch the other two use — which is what actually reaches
   * `contentEditable` (#482).
   */
  const disabled =
    sessionState === SessionState.Error || !workingDirectory || onboarding.visible;

  // IME composition truth (ref-only) shared between this keydown handler and the
  // RichInput editor. Under JCEF the native `isComposing` flag is unreliable.
  const ime = useIMEComposition();

  const palette = useCommandPalette({
    onChange,
    textareaRef,
    // A command picked mid-input is completed into the text rather than run
    // (issue #244), so put the caret back after the inserted name — the user is
    // still writing the sentence it belongs to.
    onCompleteInline: (_value, caretOffset) => {
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) setCaretOffset(el, caretOffset);
      });
    },
  });
  // Read through a ref inside onInsertMention: that callback outlives any single
  // render, and palette is recreated each one.
  const paletteRef = useRef(palette);
  paletteRef.current = palette;

  const mention = useMention({
    workingDirectory,
    value,
    onChange,
    inputRef: textareaRef,
    // @-mention selection inserts an inline path token (same chip set as Alt+K
    // editor-context inserts), then restores the caret just past the token.
    onInsertMention: (token, caretOffset, nextValue) => {
      setPathTokens(prev => (prev.includes(token) ? prev : [...prev, token]));
      // Picking a file settles the mention, so hand the shared slot back: a
      // "/command @file " line is a command again once the token is in
      // (issue #236). Without this the panel stays gone until the next keypress.
      paletteRef.current?.detectSlashCommand(nextValue, caretOffset);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) setCaretOffset(el, caretOffset);
      });
    },
  });

  // Every route that puts a saved prompt in the composer stops here first, so a
  // prompt holding `{{...}}` is answered before it is inserted rather than
  // landing as literal braces the user has to edit out.
  const variableFill = usePromptVariableFill();
  const { requestFill } = variableFill;

  const panelActions = useRef({
    editPrompt: (_prompt: ScopedPrompt) => {},
    deletePrompt: (_prompt: ScopedPrompt) => {},
    deleteCategory: (_category: PromptCategory) => {},
  });

  const promptLibrary = usePromptLibrary({
    workingDirectory,
    value,
    onChange,
    inputRef: textareaRef,
    requestFill: variableFill.requestFill,
    // `e`, the right arrow and Backspace on a highlighted row. The handlers are
    // made further down, after the hook they call into, so they are reached
    // through a ref that is filled in on every render.
    onEditPrompt: (prompt) => panelActions.current.editPrompt(prompt),
    onDeletePrompt: (prompt) => panelActions.current.deletePrompt(prompt),
    onDeleteCategory: (category) => panelActions.current.deleteCategory(category),
    // Pasting a saved prompt settles the `!!` token, so hand the shared slot
    // back the same way picking a mention does (issue #236): the pasted text may
    // itself end in a `/command` or an `@file` the other panels should answer.
    onPastePrompt: (caretOffset, nextValue) => {
      paletteRef.current?.detectSlashCommand(nextValue, caretOffset);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) setCaretOffset(el, caretOffset);
      });
    },
    // The last row of the `!!` panel opens the prompt library straight on its
    // create screen, so writing a prompt is one step from wanting one.
    onCreatePrompt: () => {
      window.dispatchEvent(
        new CustomEvent<OpenPromptLibraryDetail>(OPEN_PROMPT_LIBRARY_EVENT, {
          detail: { view: 'create' },
        }),
      );
    },
  });

  /**
   * Who this message is addressed to, once `@@` picked another live session.
   *
   * Held beside the text rather than inside it. The recipient is an address, not
   * words: a session name left in the body would be sent to the CLI as part of
   * the sentence, and the user would have to delete it by hand.
   */
  const [recipient, setRecipient] = useState<AgentRecipient | null>(null);

  /**
   * The chip IS the address, so losing the chip loses the address.
   *
   * Backspace has its own path below, but the token can also go by being
   * selected and typed over, cut, or undone. Without this the composer would
   * still be pointed at another session with nothing on screen saying so, and
   * the next Enter would deliver the message somewhere the user cannot see.
   */
  useEffect(() => {
    if (recipient && !value.includes(recipient.token)) setRecipient(null);
  }, [value, recipient]);

  /**
   * Keep the caret out of the middle of the recipient chip.
   *
   * The arrow keys are handled in keydown, but they are not the only way in: a
   * click lands the caret wherever it was aimed, and so do a drag and a restored
   * selection. A caret resting between two letters of an address is a caret
   * about to break it, so it is pushed to the nearer edge the moment it arrives.
   */
  useEffect(() => {
    if (!recipient) return;
    const el = textareaRef.current;
    if (!el) return;

    const onSelectionChange = () => {
      if (document.activeElement !== el) return;
      const selection = window.getSelection();
      if (!selection?.isCollapsed) return;
      const range = findChipRange(value, recipient.token);
      if (!range) return;
      const target = caretPushedOutOfChip(range, getCaretOffset(el));
      if (target !== null) setCaretOffset(el, target);
    };

    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [recipient, value, textareaRef]);

  /** Put a whole content in the composer: the session's draft, or a send recalled from its history. */
  const applyContent = useCallback((next: ComposerContent) => {
    onChange(next.text);
    setRecipient(next.recipient);
    setPathTokens(next.pathTokens);
    replaceAttachments(attachmentsOf(next, composerDraftStore));
    replacePendingReplies(next.replies);
    replacePendingElements(elementsOf(next));
  }, [onChange, replaceAttachments]);

  const content = useMemo(
    () => contentOfComposer({ text: value, recipient, pathTokens, attachments, replies: pendingReplies, elements: pageElements }, composerDraftStore),
    [value, recipient, pathTokens, attachments, pendingReplies, pageElements],
  );

  // A fork opens a session that has no draft yet and hands over the send it was made before.
  const location = useLocation();
  const handoffState = location.state as SessionHandoff | null;
  const handoff = useMemo<ComposerContent | null>(() => {
    const cards = handoffState?.cards ?? [];
    if (!handoffState?.promptText && cards.length === 0) return null;
    return {
      text: handoffState?.promptText ?? '',
      recipient: null,
      pathTokens: [],
      attachments: [],
      replies: cards.map((card, i) => ({ id: `handoff-${currentSessionId}-${i}`, ...card })),
      elements: [],
    };
  }, [handoffState, currentSessionId]);

  const draftChannel = useMemo(() => ({ send: bridge.send, subscribe: bridge.subscribe }), [bridge.send, bridge.subscribe]);
  const { show: showSlot, sent: draftSent, revert: revertEdit, adopt: adoptEdit, edits, isModified, isModifiedWith, hasDraft } = useComposerDraft({
    sessionId: currentSessionId,
    workingDirectory,
    channel: draftChannel,
    content,
    apply: applyContent,
    slot: historySlot,
    handoff,
  });
  // Declared after the draft, so that it has the value by the time the text on screen stops standing in for it.
  const [liveText] = useState(() => new LiveText());
  useEffect(() => liveText.set(null), [liveText, value]);

  // An edit made before the record's id of its send arrived moves under that id.
  useEffect(() => {
    for (const entry of sends) if (entry.recordId !== entry.key) adoptEdit(entry.key, entry.recordId);
  }, [sends, edits, adoptEdit]);

  // The history modal (#735). Only edits of sends the history still holds are counted.
  const [isHistoryOpen, setHistoryOpen] = useState(false);
  useEffect(() => setHistoryOpen(false), [currentSessionId]);
  const otherEdits = useMemo(
    () => sends.filter((entry) => entry.recordId !== historySlot?.key && edits[entry.recordId] !== undefined).length,
    [sends, edits, historySlot?.key],
  );
  const openHistory = useCallback(() => {
    disarmGuard();
    setHistoryOpen(true);
  }, [disarmGuard]);
  const closeHistory = useCallback(() => {
    setHistoryOpen(false);
    // Deferred past the dialog's unmount, which would otherwise take the focus with it.
    setTimeout(() => textareaRef.current?.focus(), 0);
  }, [textareaRef]);
  const recallFromHistory = useCallback(async (sendKey: string) => {
    if (!(await contentOf(sendKey))) return;
    const step = recall(sendKey);
    if (step === null || step === 'guard' || step === 'reading') return;
    showSlot(step.slot);
    setCaretRequest({ at: 'end' });
    closeHistory();
  }, [contentOf, recall, showSlot, closeHistory]);

  const sendToSession = useSendToSession();
  const { sendMessage } = chatStream;

  /**
   * Send what is in the composer, to this session or to the one `@@` picked.
   *
   * Both the Enter key and the send button come through here, so a message
   * cannot go one way from the keyboard and another from the mouse.
   *
   * A message addressed elsewhere carries no attachments: the delivery is a
   * plain string, so a file picked here has nowhere to travel. They are left
   * attached rather than dropped silently, so the next message the user sends
   * to this session still has them.
   */
  const submitComposer = useCallback((invertFollowUp = false) => {
    if (disabled) return;
    // A file still travelling has no path yet, so the message would leave without it.
    if (uploads.length > 0) return;
    if (!value.trim() && attachments.length === 0 && pageElements.length === 0 && pendingReplies.length === 0) return;

    if (recipient) {
      // Two forms of the same message. What the user typed, chip and all, is
      // what they see in their own bubble — the chip is how they addressed it,
      // so it belongs in the record of what they said. What travels is that text
      // with the chip cut off: to the other session the chip is not words, and
      // leaving `@@fix the proxy` at the front would read as the opening line.
      const body = value.replace(recipient.token, '').trim();
      // The chip goes into the transcript wrapped, so the bubble can still find
      // where it starts and ends once this component's state is gone — and so
      // the record keeps the session id, which outlives the name.
      const shown = wrapChipForTranscript(value, recipient.token, {
        sessionId: recipient.sessionId,
        agentName: recipient.name,
        sessionDir: recipient.sessionDir,
      });
      sendToSession(recipient.name, shown, body, { inputMode: mode, sendMessage });
      onChange('');
      setRecipient(null);
      setPathTokens([]);
      resetHistory();
      draftSent(historySlot !== null);
      return;
    }

    const delivery = onSubmit(undefined, mode, attachments.length > 0 ? attachments : undefined, invertFollowUp, queueWhileWaiting, { pathTokens });
    // The message is handed to the CLI before the question it replaces is closed: the CLI then finds the message
    // waiting when the question ends and reads both together, in one turn.
    if (onQuestionReplied) Promise.resolve(delivery).finally(onQuestionReplied);
    clearAttachments();
    setPathTokens([]);
    resetHistory();
    // Last: after a send of the history, the draft that waited behind it comes back into the box.
    draftSent(historySlot !== null);
  }, [
    disabled,
    value,
    attachments,
    pageElements,
    pendingReplies,
    uploads,
    resetHistory,
    draftSent,
    historySlot,
    recipient,
    sendToSession,
    mode,
    sendMessage,
    onChange,
    onSubmit,
    queueWhileWaiting,
    onQuestionReplied,
    pathTokens,
    clearAttachments,
  ]);

  // A message taken back before the CLI read it: what it had attached and the paths it named come back with its text.
  const { composerRestore, takeComposerRestore } = chatStream;
  useEffect(() => {
    if (!composerRestore) return;
    restoreAttachments(composerRestore.attachments);
    setPathTokens((prev) => [...composerRestore.pathTokens.filter((token) => !prev.includes(token)), ...prev]);
    takeComposerRestore(composerRestore.id);
  }, [composerRestore, restoreAttachments, takeComposerRestore]);

  // A reply card added with ⌘↵ asks for the message to go out as soon as the card is in the box. This waits for
  // the card to show up in `pendingReplies`, so the send sees it.
  useEffect(() => {
    if (pendingReplies.length === 0 || !takeSendRequest()) return;
    submitComposer();
  }, [pendingReplies, submitComposer]);

  const agentMention = useAgentMention({
    currentSessionId,
    value,
    onChange,
    inputRef: textareaRef,
    // Picking a session settles the `@@` token, so hand the shared slot back the
    // same way picking a mention or a prompt does (issue #236).
    onPickRecipient: (picked, caretOffset, nextValue) => {
      setRecipient(picked);
      paletteRef.current?.detectSlashCommand(nextValue, caretOffset);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) setCaretOffset(el, caretOffset);
      });
    },
  });


  /**
   * Open the library on this prompt's edit screen.
   *
   * The panel is left open underneath: the editor is a modal over the composer,
   * and when it closes, by saving or by cancelling, the user is back in the panel
   * they came from rather than in an empty composer.
   */
  const editSavedPrompt = useCallback((prompt: ScopedPrompt) => {
    window.dispatchEvent(
      new CustomEvent<OpenPromptLibraryDetail>(OPEN_PROMPT_LIBRARY_EVENT, {
        detail: { view: 'list', edit: { scope: prompt.scope, prompt } },
      }),
    );
  }, []);

  // The editor opened from the panel went away. The prompt may have changed, so
  // the panel re-reads the library, and the composer gets the focus back so the
  // arrow keys are the panel's again.
  const reloadPromptLibrary = promptLibrary.reload;
  const returnFocusToComposer = promptLibrary.returnFocusToComposer;
  useEffect(() => {
    const handler = () => {
      reloadPromptLibrary();
      // With the caret back after the `!!`, where it was when the edit began.
      returnFocusToComposer();
    };
    window.addEventListener(PROMPT_EDIT_CLOSED_EVENT, handler);
    return () => window.removeEventListener(PROMPT_EDIT_CLOSED_EVENT, handler);
  }, [reloadPromptLibrary, returnFocusToComposer]);

  /** Remove a prompt from the panel, after asking. Deleting cannot be undone. */
  const deleteSavedPrompt = useCallback(
    async (prompt: ScopedPrompt) => {
      const confirmed = await confirm({
        title: tCommon('promptLibrary.deleteTitle'),
        message: tCommon('promptLibrary.deleteMessage', { name: prompt.name }),
        confirmLabel: tCommon('promptLibrary.delete'),
        variant: 'danger',
      });
      if (!confirmed) return;
      await promptLibrary.deletePrompt(prompt);
    },
    [confirm, tCommon, promptLibrary],
  );

  /** Remove a category from the panel, after asking. Its prompts stay. */
  const deleteSavedCategory = useCallback(
    async (category: PromptCategory) => {
      const confirmed = await confirm({
        title: tCommon('promptLibrary.deleteCategoryTitle'),
        message: tCommon('promptLibrary.deleteCategoryMessage', { name: category.name }),
        confirmLabel: tCommon('promptLibrary.delete'),
        variant: 'danger',
      });
      if (!confirmed) return;
      await promptLibrary.deleteCategory(category);
    },
    [confirm, tCommon, promptLibrary],
  );
  panelActions.current = {
    editPrompt: editSavedPrompt,
    deletePrompt: (prompt) => void deleteSavedPrompt(prompt),
    deleteCategory: (category) => void deleteSavedCategory(category),
  };

  // Backend pushes EDITOR_CONTEXT (the file the user is viewing + selection)
  // → insert `relativePath[#L..]` at the composer caret.
  // shouldFocus is controlled by the focusInputOnEditorContext user setting (default true).
  useEditorContext({
    value,
    onChange,
    textareaRef,
    currentWorkingDir: workingDirectory ?? '',
    shouldFocus: appSettings.focusInputOnEditorContext ?? true,
    onInsertToken: (token) =>
      setPathTokens(prev => (prev.includes(token) ? prev : [...prev, token])),
  });

  // A page element picked in the Browser pane arrives as a chip in the attachment row, with its picture.
  useEffect(() => subscribeComposerElements((_token, element, imageName) => {
    if (element.screenshot && imageName) void addImageAttachment(new File([pngFromBase64(element.screenshot)], imageName, { type: 'image/png' }), ImageAttachSource.Button);
  }), [addImageAttachment]);
  // Taking a chip out takes its picture out with it.
  const removePageElement = useCallback((token: string) => {
    const entry = getPendingElements().find((e) => e.token === token);
    const picture = entry?.imageName ? attachments.find((att) => att instanceof ImageAttachment && att.fileName === entry.imageName) : undefined;
    if (picture) removeAttachment(picture.id);
    removePendingElement(token);
  }, [attachments, removeAttachment]);
  useEffect(() => subscribeComposerImages((png, name) => {
    void addImageAttachment(new File([png], name, { type: 'image/png' }), ImageAttachSource.Button);
  }), [addImageAttachment]);
  // A file card's "attach" entry: the file becomes a chip by its path, as if it had been picked.
  useEffect(() => subscribeComposerFiles((path, name, size) => addFileAttachment(path, name, size)), [addFileAttachment]);

  const handleCompact = useCallback(() => {
    const slashSection = palette.sections.find(s => s.id === PanelSectionId.SlashCommands);
    const compactItem = slashSection?.items.find(item => item.label === '/compact');
    if (compactItem?.type === PanelItemType.Command) {
      (compactItem as CommandItem).action();
    }
  }, [palette.sections]);

  // 커맨드 팔레트 "Mention file..." 항목 연동
  useEffect(() => {
    const handleMentionFromPalette = () => {
      // Defer to the next tick so that the palette closes before we insert @
      setTimeout(() => {
        const el = textareaRef.current;
        if (!el) return;

        onChange('@');
        mention.detectMention('@', 1);

        requestAnimationFrame(() => {
          el.focus();
          setCaretOffset(el, 1);
        });
      }, 0);
    };
    window.addEventListener('command-palette:mention-file', handleMentionFromPalette);
    return () => window.removeEventListener('command-palette:mention-file', handleMentionFromPalette);
  }, [onChange, mention, textareaRef]);

  // Focus on session change or when input becomes enabled
  useEffect(() => {
    if (!disabled) {
      const timer = setTimeout(() => {
        textareaRef.current?.focus();
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [currentSessionId, disabled, textareaRef]);

  // Focus the textarea when the window regains focus, and after a plain click
  // (#513). Nothing here reacts to a mouse press: a press is where a word or
  // drag selection starts, and cancelling it broke selection. See
  // ComposerFocusPolicy for the rules, including why only `body` holding the
  // focus lets the composer take it (the focus ping-pong between the editor tab
  // and the other JCEF window).
  const focusPolicyRef = useRef<ComposerFocusPolicy | null>(null);
  if (focusPolicyRef.current === null) {
    focusPolicyRef.current = new ComposerFocusPolicy(document, () => textareaRef.current?.focus());
  }
  useEffect(() => focusPolicyRef.current!.attach(), []);
  useOnWindowFocus(() => focusPolicyRef.current!.restoreOnWindowFocus());
  // The IDE selected this chat tab (#621): the window regaining focus alone is not enough, a
  // button left focused on the last visit stops it. See ComposerFocusPolicy.restoreOnTabSelected.
  useEffect(() => {
    const onTabSelected = () => focusPolicyRef.current!.restoreOnTabSelected();
    window.addEventListener('ide-tab-selected', onTabSelected);
    return () => window.removeEventListener('ide-tab-selected', onTabSelected);
  }, []);

  // 세션 전환 시 ChatInput 로컬 상태 리셋
  const prevChatInputSessionRef = useRef(currentSessionId);
  useEffect(() => {
    const prev = prevChatInputSessionRef.current;
    prevChatInputSessionRef.current = currentSessionId;
    if (prev !== null && prev !== currentSessionId) {
      // What the composer holds is the draft hook's to change.
      // 새 세션에서는 동의 배너를 다시 노출한다(미응답 상태인 경우).
      setConsentDismissed(false);
    }
  }, [currentSessionId]);

  // A session another IDE window's backend runs: this tab only watches it (its stream is the transcript), so nothing
  // here says it is working. The backends say so through the session activity, and the stop button follows it: the stop
  // is handed to the backend that runs the CLI. Only for a session such a backend holds: one that runs in the desktop
  // app or in a program of its own cannot be stopped from here.
  const { activity: sessionActivity, heldElsewhere } = useSessionActivity();
  const doingElsewhere = currentSessionId ? sessionActivity[currentSessionId] : undefined;
  const runningElsewhere =
    !!currentSessionId && heldElsewhere.has(currentSessionId) && (doingElsewhere === SessionActivity.Running || doingElsewhere === SessionActivity.Awaiting);

  const isActive = isStreaming
    || runningElsewhere
    || sessionState === SessionState.WaitingPermission
    || sessionState === SessionState.HasDiff;

  const isInterruptible = isActive;

  // Counts the Escapes that follow an interrupt (issue #330). A ref, not state:
  // it must survive re-renders without causing any, and the keydown effect reads
  // it directly.
  const escapeStreak = useRef(new EscapeStreak());
  const { cancelAllRunning, runningCount } = useBackgroundTaskActions();

  // Escape ×3 on an idle chat offers to stop the background tasks the interrupt
  // left running. Nothing running means nothing to ask about, so the gesture
  // stays silent rather than opening a dialog with no subject.
  const confirmStopBackgroundTasks = useCallback(async () => {
    if (runningCount === 0) return;
    const ok = await confirm({
      title: t('backgroundTasks.stopAll.title'),
      message: t('backgroundTasks.stopAll.message', { count: runningCount }),
      confirmLabel: t('backgroundTasks.stopAll.confirm'),
      variant: 'danger',
    });
    if (ok) cancelAllRunning();
  }, [runningCount, confirm, cancelAllRunning, t]);

  // ESC key: interrupt streaming or active state. Suppressed while the
  // schedule-send popover is open — there Escape closes the popover instead of
  // interrupting the stream (the popover owns its own Escape handler).
  //
  // Escape also carries a second gesture: three more presses on an already-idle
  // chat ask about stopping the background tasks the interrupt deliberately left
  // running (issue #330). EscapeStreak owns that rule; see its note on why a
  // four-tap run is interrupt + three.
  useEffect(() => {
    const handleEscKey = (e: globalThis.KeyboardEvent) => {
      // Not an Escape something else already used (a panel or dialog closing
      // itself): that is the user cancelling THAT, not asking to stop the response.
      if (!escapeMayInterrupt(e, showSchedulePopover)) return;

      if (isInterruptible) {
        e.preventDefault();
        escapeStreak.current.press(true);
        onStop();
        // Re-focus textarea after interrupt
        setTimeout(() => textareaRef.current?.focus(), 50);
        return;
      }

      // Idle chat. Only take over the key once the streak completes, so a lone
      // Escape still reaches whatever else listens for it.
      if (escapeStreak.current.press(false)) {
        e.preventDefault();
        void confirmStopBackgroundTasks();
      }
    };

    window.addEventListener('keydown', handleEscKey);
    return () => window.removeEventListener('keydown', handleEscKey);
  }, [isInterruptible, onStop, textareaRef, showSchedulePopover, confirmStopBackgroundTasks]);

  // A prompt picked in the library modal lands at the END of whatever is already
  // in the composer, not at the caret: while the modal was open the composer had
  // no visible caret, so "where the caret was" is not a place the user chose.
  useEffect(() => {
    const handler = (e: Event) => {
      const content = (e as CustomEvent<InsertPromptDetail>).detail?.content;
      if (!content) return;

      // Placeholders are answered first; a prompt without any goes straight in.
      requestFill(content, (filled) => {
        const el = textareaRef.current;
        el?.focus();

        const currentValue = el?.textContent ?? value;
        const insertAt = currentValue.length;
        const nextValue = currentValue + filled;
        const caretOffset = insertAt + filled.length;

        const handledByBrowser = el
          ? replaceRangeWithText(el, insertAt, insertAt, filled)
          : false;
        if (!handledByBrowser) onChange(nextValue);

        requestAnimationFrame(() => {
          const target = textareaRef.current;
          if (target) setCaretOffset(target, caretOffset);
        });
        // The pasted text may itself end in a `/command` or an `@file`, so let
        // the panels that own those decide whether they belong on screen now.
        paletteRef.current?.detectSlashCommand(nextValue, caretOffset);
      });
    };
    window.addEventListener(INSERT_PROMPT_EVENT, handler);
    return () => window.removeEventListener(INSERT_PROMPT_EVENT, handler);
  }, [value, onChange, textareaRef, requestFill]);

  // The record of pressed keys follows the box: it starts over whenever the box
  // is emptied or filled by something other than typing (submit, history).
  useEffect(() => typedKeys.noteValue(value), [value]);

  const handleRichChange = useCallback((newValue: string) => {
    typedKeys.noteTyped(newValue);
    onChange(newValue);
    // The caret decides which of the two dropdowns owns the slot above the
    // composer, so resolve it before either detector runs (issue #236).
    const caret = textareaRef.current ? getCaretOffset(textareaRef.current) : newValue.length;
    palette.detectSlashCommand(newValue, caret);
    mention.detectMention(newValue, caret);
    promptLibrary.detectPrompt(newValue, caret);
    agentMention.detectAgent(newValue, caret);
  }, [onChange, palette, mention, promptLibrary, agentMention, textareaRef]);

  // Text features offer to type: the title after `/rename `, the next prompt the CLI guessed.
  const suggestions = useChatInputSuggestions({
    value,
    onChange,
    textareaRef,
    suspended: disabled || dictation.isRecording,
  });
  const offersAcceptButton = suggestions.ghost !== null && suggestions.touch;

  const handleKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    // Feed the IME truth: keyCode 229 means the IME is still processing this
    // keystroke, so mark composition active before any Enter decision runs.
    ime.noteKeyDown(e.nativeEvent.keyCode);
    // Only the Up that follows the guard goes into the history; any other key stands it down.
    if (e.key !== 'ArrowUp' || e.shiftKey) disarmGuard();

    // Write down which physical key this is, so a command typed with another
    // layout on can be read back as the keys that were pressed. A key only
    // extends the record when it lands at the end of the line.
    const editor = e.currentTarget;
    const caretAtEnd = window.getSelection()?.isCollapsed === true
      && getCaretOffset(editor) === (editor.textContent ?? '').length;
    typedKeys.noteKeyDown(e.nativeEvent, caretAtEnd);

    // Ahead of every panel below: the slash panel is still open on `/rename ` and would
    // claim Tab to pick a command.
    if (suggestions.handleKeyDown(e)) return;

    // 받아쓰기 토글은 여기서 처리하지 않는다. useGlobalShortcut이 window의
    // capture 단계에서 먼저 가로채므로, 포커스가 어디에 있든 동작한다.

    // Shift+Tab: 모드 전환
    if (e.shiftKey && e.key === 'Tab') {
      e.preventDefault();
      cycleMode();
      return;
    }

    // Cmd+Arrow is not handled here. useCaretBoundaryKeys claims it at the
    // window in the capture phase, for every text field in the app at once —
    // including this one, and including the history navigation below, which
    // reads a bare ArrowUp and must not see a Cmd+ArrowUp meaning "go to the
    // top of the text".

    // Backspace just past the recipient chip removes the whole chip in one
    // press, the way it does in any mention field. Character-by-character
    // deletion of a chip is the behaviour nobody wants: the first press would
    // leave `@fix the prox`, which is no longer an address and no longer a word.
    //
    // Only with the caret collapsed immediately after the token; anywhere else
    // the key is deleting ordinary text and must be left alone.
    if (recipient) {
      const el = textareaRef.current;
      const selection = window.getSelection();
      const collapsed = selection?.isCollapsed ?? true;
      const caret = el ? getCaretOffset(el) : -1;
      const range = findChipRange(value, recipient.token);

      if (el && collapsed && range && caret >= 0) {
        // The arrows step over the chip in one press, in both directions, so it
        // reads as a single character rather than a run of letters to walk.
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const target = caretAfterArrow(range, caret, e.key);
          if (target !== null) {
            e.preventDefault();
            setCaretOffset(el, target);
            return;
          }
        }

        // Backspace from the trailing edge, Delete from the leading one: either
        // way the whole chip goes, because half a chip addresses nothing.
        const cut =
          e.key === 'Backspace'
            ? backspaceRange(range, caret)
            : e.key === 'Delete'
              ? deleteRange(range, caret)
              : null;
        if (cut) {
          e.preventDefault();
          const [from, to] = cut;
          const nextValue = value.slice(0, from) + value.slice(to);
          if (!replaceRangeWithText(el, from, to, '')) onChange(nextValue);
          setRecipient(null);
          return;
        }
      }
    }

    // Prompt library interaction. First of the three because `!!` is the most
    // specific trigger, and because the render order below puts it first too —
    // #236 was caused by a keydown order that disagreed with the render order.
    if (promptLibrary.isActive && promptLibrary.handleKeyDown(e)) return;

    // Active sessions. Sits between the prompt library and the file mention
    // because `@@` is the more specific of the two at-sign triggers, and because
    // the render order below reads the same way — #236 was caused by a keydown
    // order that disagreed with the render order.
    if (agentMention.isActive && agentMention.handleKeyDown(e)) return;

    // Mention interaction (must precede slash command handling)
    if (mention.isActive && mention.handleKeyDown(e)) return;

    // Slash command interaction
    if (palette.handleSlashKeyDown(e, value)) return;

    // Send or break the line, per the composer shortcut settings. Enter is
    // double-detected (key OR keyCode 13) because non-English layouts under JCEF
    // can surface it with a non-"Enter" key string (issue #215).
    const isEnterKey = e.key === 'Enter' || e.nativeEvent.keyCode === 13;
    // Combine our composition truth with the native flag: either being set
    // means "in composition", since JCEF's native flag alone is unreliable.
    const isIMEComposing = ime.isComposing() || e.nativeEvent.isComposing;
    const composerAction = composerKeyAction(
      {
        key: e.key,
        code: e.nativeEvent.code,
        keyCode: e.nativeEvent.keyCode,
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
        isComposing: isIMEComposing,
        isMobile: isMobile(),
      },
      composerBindings(appSettings),
    );

    // Both send; the derived one sends with the follow-up behavior flipped for
    // this message alone, which is what the setting's description promises.
    if (
      composerAction === ComposerKeyAction.Send ||
      composerAction === ComposerKeyAction.SendInverted
    ) {
      e.preventDefault();
      submitComposer(composerAction === ComposerKeyAction.SendInverted);
      return;
    }

    if (composerAction === ComposerKeyAction.Newline) {
      // Inserted explicitly (issue #215): under JCEF a plain Enter in a
      // non-English layout is otherwise swallowed as an IME commit and no line
      // break appears. A composition owns its own keystrokes, and
      // composerKeyAction has already refused to act during one.
      e.preventDefault();
      insertNewlineAtCursor();
      const text = e.currentTarget.textContent ?? '';
      handleRichChange(text);
      return;
    }

    // Enter that reaches here is one a composition is holding; leave it alone.
    if (isEnterKey) return;

    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !palette.showSlashCommands) {
      // A held modifier asks for something else: Shift selects (#396), and the others are the system's own moves.
      if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || isIMEComposing) return;
      const up = e.key === 'ArrowUp';
      const el = e.currentTarget;
      const move = historyArrow(up ? CaretDirection.Backward : CaretDirection.Forward, readCaret(el));
      if (move === ArrowMove.Native) return;
      if (move !== ArrowMove.Leave) {
        e.preventDefault();
        setCaretOffset(el, move === ArrowMove.ToStart ? 0 : caretLength(el));
        return;
      }

      const step = up ? navigateUp() : navigateDown();
      if (step === null) return;
      e.preventDefault();
      if (step === 'guard' || step === 'reading') return;
      showSlot(step.slot);
      // Land on the edge the walk goes on from, so the same arrow keeps stepping through the sends.
      setCaretRequest({ at: up ? 'start' : 'end' });
    }
  }, [disabled, value, attachments.length, submitComposer, onSubmit, navigateUp, navigateDown, disarmGuard, showSlot, onChange, palette, mention, promptLibrary, cycleMode, clearAttachments, mode, appSettings.useCtrlEnterToSend, appSettings.composerSendShortcut, appSettings.composerSendShortcutCustom, appSettings.composerNewlineShortcut, appSettings.composerNewlineShortcutCustom, ime, handleRichChange, textareaRef, suggestions.handleKeyDown]);

  // Wrap the attachment paste handler so files keep their dedicated path while
  // text goes through the browser's own editing pipeline.
  //
  // Text is deliberately NOT intercepted (issue #286). Cancelling the paste and
  // writing the result through onChange used to strip formatting and keep
  // `value` authoritative, but it also meant the browser never recorded the
  // edit, so Cmd/Ctrl+Z could not undo a paste while text typed afterwards
  // undid normally. The editor is `contentEditable="plaintext-only"`, which
  // already drops rich markup on paste, so letting the default run costs us
  // nothing on formatting and restores undo. The resulting `input` event feeds
  // handleRichChange, which keeps `value` in sync and runs both detectors.
  const handleRichPaste = useCallback((e: ReactClipboardEvent<HTMLDivElement>) => {
    // A middle click pastes what is selected, not what was copied (#754). The browser's
    // paste goes ahead, and only the host's selection may correct or complete it.
    if (isJetBrains() && takeMiddleClickPaste()) {
      void pasteFromHost(e.currentTarget, {
        pastedText: e.clipboardData.getData('text/plain'),
        textBefore: e.currentTarget.textContent ?? '',
        fromSelection: true,
      });
      return;
    }

    // Files copied in a file manager (a spreadsheet, a document, a folder) give the page
    // no path to attach. In the IDE the host reads the paths off the system clipboard
    // and sends them the way a drop does, so the paste is cancelled and the host asked.
    if (isJetBrains() && clipboardCarriesFileForHost(e.clipboardData, isInlineImageType)) {
      e.preventDefault();
      void pasteFromHost(e.currentTarget);
      return;
    }

    if (clipboardCarriesFile(e.clipboardData)) {
      // Delegate file handling (it calls preventDefault itself when it takes the paste).
      handlePaste(e);
      return;
    }

    // A paste that carries nothing at all is how the clipboard looks to this
    // browser on a Wayland desktop that has not handed it over (#278). The default
    // paste would insert nothing, so cancel it and finish the paste with what the
    // IDE host reads off the clipboard. A clipboard that really is empty gets the
    // same empty answer back, and nothing happens, as it would have anyway.
    if (clipboardIsEmpty(e.clipboardData)) {
      e.preventDefault();
      void pasteFromHost(e.currentTarget);
      return;
    }

    // In the IDE, a copy made in the project tree can leave only the file names as text on the
    // system clipboard, so text alone cannot tell "copied files" from "copied words". The host
    // knows. The text still goes in the way it always did (below); the host is asked beside it,
    // and when it holds files their chips replace the names that went in.
    if (isJetBrains()) {
      // A paste with markup but no plain text is asked too (#715): the browser can have nothing
      // useful to insert for it, and the host knows what the clipboard really holds.
      const text = e.clipboardData.getData('text/plain');
      void pasteFromHost(e.currentTarget, { pastedText: text, textBefore: e.currentTarget.textContent ?? '' });
    }

    // Text falls through untouched: the default paste inserts it, records the
    // undo entry, and fires `input`, which handleRichChange picks up.
  }, [handlePaste, pasteFromHost]);

  const hasValue = (!!value.trim() || attachments.length > 0 || pageElements.length > 0 || pendingReplies.length > 0) && uploads.length === 0;

  // Whatever is in the composer, even an upload still under way, puts a message together there: the wrap-up
  // box's key shortcut stands back for as long as that is so.
  const composerHasContent = hasValue || uploads.length > 0;
  const composerUse = useComposerInUse();

  // While a turn runs, the placeholder names what this message will actually do. Saying "Queue another message" with
  // steering on would describe the setting the user turned off.
  const runningPlaceholder =
    resolveFollowUpBehavior(appSettings) === FollowUpBehavior.Steer
      ? t('chatInput.placeholder.steerMessage')
      : t('chatInput.placeholder.queueMessage');
  const { placeholder, roomRef: placeholderRoomRef, measure: placeholderMeasure } = useFittingPlaceholder(
    isStreaming
      ? followUpKeys?.full ?? runningPlaceholder
      : t('chatInput.placeholder.hint', { send: sendKeyLabel(appSettings) }),
    // A narrow composer leaves out what the Enter key does.
    isStreaming ? followUpKeys?.otherKeyOnly ?? runningPlaceholder : t('chatInput.placeholder.hintShort'),
  );
  useEffect(() => {
    setComposerHasContent(composerHasContent);
    return () => setComposerHasContent(false);
  }, [composerHasContent, setComposerHasContent]);

  return (
    <InputColumn>
      {/* 텔레메트리 동의 인풋배너: 미응답(PENDING)이고 이 세션에서 닫지 않았을 때만 표시 */}
      {showConsentBanner && (
        <TelemetryConsentBanner
          onAccept={() => void acceptConsent(ConsentSource.BANNER)}
          onDeny={() => void denyConsent(ConsentSource.BANNER)}
          onClose={() => {
            setConsentDismissed(true);
            trackConsentBanner(ConsentBannerAction.DISMISS);
          }}
        />
      )}
      {/* Auto mode 강등 안내: auto를 요청했으나 CLI가 이 환경에서 미지원이라 기본 모드로 적용한 경우 */}
      {autoFallbackNotice && (
        <InputBanner
          message={t('chatInput.autoModeFallback')}
          onClose={dismissAutoFallback}
        />
      )}
      {/* 음성 입력 실패 안내. 툴팁이 아니라 인풋배너인 이유는, 사용자가 무언가
          해야 하는 안내(권한 허용·로그인)를 호버해야만 보이는 자리에 두면 안 되기
          때문이다. 앞으로 다른 위치의 기능이 실패할 때도 같은 배너를 재사용한다.

          extend-kit 미설치는 여기 오지 않는다 — 첫 사용 질문이 마이크를 누른
          직후에 설치를 제안하므로, 킷이 없어 실패하는 상황 자체가 그 질문에
          "설치" 로 답한 뒤에나 남는다(설치 실패는 그 자리에서 토스트로 알린다). */}
      {dictation.error && (
        <InputBanner
          message={
            dictation.error.kitMissing
              ? t('chatInput.dictation.kitMissing')
              : // Installed but behind. "Install it" would be a wrong
                // instruction for something already on the machine, even though
                // the button beside this sentence is the same install button.
                dictation.error.kitTooOld
                ? t('chatInput.dictation.kitTooOld')
                : // Installed, and the backend could not run it. The sentence
                  // names that much and then hands over the failed run's own
                  // words: we do not know the cause, and the one we have
                  // measured (a Windows path with a space in it) is not
                  // something a user could have guessed from "kit missing",
                  // which is what this case used to say (#471).
                  dictation.error.kitUnusable
                ? t('chatInput.dictation.kitUnusable', { message: dictation.error.message })
                : // Said in full rather than as "signed out", because the user
                // reaching this is usually NOT signed out: an API key
                // authenticates everything else here and only dictation refuses
                // it, so a banner that just says "sign in" reads as a bug (#355).
                dictation.error.notLoggedIn
                ? t('chatInput.dictation.notLoggedIn')
                : dictation.error.message === 'micDenied'
                ? // Where the block lives differs by environment, and pointing at
                  // the wrong place leaves the user hunting. In a browser the
                  // refusal is remembered per site and only the address-bar
                  // control clears it — no API can re-prompt. Inside the IDE we
                  // grant it ourselves, so a refusal there came from the OS.
                  isBrowser()
                  ? t('chatInput.dictation.micDeniedBrowser')
                  : t('chatInput.dictation.micDenied')
                : dictation.error.message === 'noMic'
                  ? t('chatInput.dictation.noMic')
                  : // Anything else is relayed VERBATIM. We do not know what
                    // else the stream can refuse with, and a message of our own
                    // would have to guess: a 401 handshake rejection can be an
                    // expired token or an account without access, and the next
                    // failure may be neither. Replacing the text with a summary
                    // that covers both would be a summary that is wrong as soon
                    // as a third cause appears, and it throws away the one
                    // string the user can search for (#418).
                    //
                    // What IS ours to add is what the stream told us alongside
                    // it: `fatal` means retrying cannot help, so pressing the
                    // microphone again is not the next step. That is relayed
                    // fact, not our diagnosis.
                    dictation.error.fatal
                    ? t('chatInput.dictation.errorFatal', { message: dictation.error.message })
                    : t('chatInput.dictation.error', { message: dictation.error.message })
          }
          actions={
            // Absent and out-of-date share this button: INSTALL_CCB installs at
            // @latest, which is also what updates an existing kit. A kit that is
            // installed and cannot be RUN is deliberately not here — installing
            // it again changes nothing about why it would not start, so it falls
            // through to the documentation link below.
            dictation.error.kitMissing || dictation.error.kitTooOld ? (
              <button
                type="button"
                onClick={installKit}
                disabled={installingKit}
                className="rounded px-2 py-1 text-[0.7692rem] font-medium text-text-link hover:bg-state-info-bg transition-colors disabled:opacity-50"
              >
                {installingKit
                  ? t('chatInput.dictation.installing')
                  : dictation.error.kitTooOld
                    ? t('chatInput.dictation.update')
                    : t('chatInput.dictation.install')}
              </button>
            ) : dictation.error.notLoggedIn ? (
              // The same login page AuthErrorBanner sends people to, rather
              // than a second way in: naming the problem without offering the
              // one action that fixes it is what the kit-missing branch above
              // already refuses to do.
              <button
                type="button"
                onClick={navigateToLogin}
                className="rounded px-2 py-1 text-[0.7692rem] font-medium text-text-link hover:bg-state-info-bg transition-colors"
              >
                {t('authError.login')}
              </button>
            ) : (
              // The complaint in #418 was not the wording, it was that the
              // wording was all there was: "There is no additional information,
              // manuals, docs. Nothing." The message above stays exactly as the
              // stream sent it; this is the way out of it. The branches that
              // already offer an action keep theirs, since a doc link is a
              // poorer answer than the button that fixes the problem.
              <a
                href={featureDocUrl('029-voice_to_text')}
                target="_blank"
                rel="noreferrer"
                className="rounded px-2 py-1 text-[0.7692rem] font-medium text-text-link hover:bg-state-info-bg transition-colors"
              >
                {t('chatInput.dictation.help')}
              </a>
            )
          }
          onClose={dictation.dismissError}
        />
      )}
      {/* SDUI 공지(INPUT_BANNER): 서버가 내려주는 공지가 있을 때만 표시 */}
      <AnnouncementInputBannerSlot />
      {/* Messages held in the backend queue (the "queue" follow-up-behavior
          setting). Drawn exactly as ChatStreamContext.queuedMessages reports
          it — this component holds nothing of its own. */}
      <QueuedMessagesStack
        messages={queuedMessages}
        onCancel={cancelQueuedMessage}
        onSteer={steerQueuedMessage}
        onMerge={mergeQueuedMessages}
        onMove={moveQueuedMessage}
      />
      {/* The composer itself. Its shape is NextGenInputFrame's; what is here goes into its slots. Drag and drop is
          taken by window-level listeners across the whole panel. */}
      <NextGenInputFrame
        isDragOver={isDragOver}
        rootProps={composerUse.handlers}
        // Blank lines count: what is typed takes its room whether or not it can be sent.
        // A suggestion needs the room typed text needs: it wraps, and on a narrow screen takes the whole width.
        expanded={composerUse.inUse || value !== '' || composerHasContent || suggestions.ghost !== null}
        overlays={<>
        {/* Prompt library panel. Shares this slot with the mention dropdown and
            the slash command panel, and wins it while the caret is in a `!!`
            token. Rendered first to match the keydown order above. */}
        {promptLibrary.isActive && (
          <div className="absolute bottom-full start-0 w-full z-20">
            <PromptDropdown
              rows={promptLibrary.rows}
              allPrompts={promptLibrary.allPrompts}
              memberPrompts={promptLibrary.memberPrompts}
              selectedIndex={promptLibrary.selectedIndex}
              isLoading={promptLibrary.isLoading}
              hasLoaded={promptLibrary.hasLoaded}
              categoryRows={promptLibrary.categoryRows}
              selectedCategory={promptLibrary.selectedCategory}
              focusedPane={promptLibrary.focusedPane}
              onSelectCategory={promptLibrary.selectCategory}
              onFilePrompt={(prompt, categoryIds) =>
                void promptLibrary.setPromptCategories(prompt, categoryIds)
              }
              onSelect={promptLibrary.selectRow}
              onEdit={editSavedPrompt}
              onDelete={(prompt) => void deleteSavedPrompt(prompt)}
              editingCategory={promptLibrary.editingCategory}
              onRenameCategory={(id, name) => void promptLibrary.renameCategory(id, name)}
              onCancelCategoryEdit={promptLibrary.cancelCategoryEdit}
              onClose={promptLibrary.close}
            />
          </div>
        )}

        {/* Asks for a prompt's `{{...}}` values. Rendered here, above the
            composer it will insert into, so both routes that pick a prompt get
            the same dialog. */}
        {variableFill.pending && (
          <PromptVariablesModal
            content={variableFill.pending.content}
            names={variableFill.pending.names}
            onSubmit={variableFill.submit}
            onCancel={variableFill.cancel}
          />
        )}

        {/* Active-session panel. Shares this slot too, and wins it while the
            caret is in a `@@` token. The file mention detector rejects `@@` on
            its own, so the two can never both want it; the guard below states
            that rather than relying on it. */}
        {agentMention.isActive && !promptLibrary.isActive && (
          <div className="absolute bottom-full start-0 w-full z-20">
            <AgentMentionDropdown
              rows={agentMention.rows}
              selectedIndex={agentMention.selectedIndex}
              isPending={agentMention.isPending}
              isFetching={agentMention.isFetching}
              onRefresh={agentMention.refresh}
              onSelect={agentMention.selectRow}
              onClose={agentMention.close}
            />
          </div>
        )}

        {/* Mention dropdown. Shares this slot with the slash command panel;
            the panel yields whenever the caret is in an @token (issue #236),
            so the two never render at once. */}
        {mention.isActive && !promptLibrary.isActive && !agentMention.isActive && (
          <div className="absolute bottom-full start-0 w-full z-20">
            <MentionDropdown
              results={mention.results}
              selectedIndex={mention.selectedIndex}
              isLoading={mention.isLoading}
              onSelect={mention.selectResult}
              onClose={mention.close}
            />
          </div>
        )}

        {/* Slash command panel. Yields the shared slot to an active mention so
            the two can never stack — matching the keydown order above, where
            mention handling also runs first. detectSlashCommand already closes
            the panel on caret-in-@token; this also covers the paths that open
            it without a caret (e.g. the "/" toolbar button). */}
        {palette.showSlashCommands && !mention.isActive && !promptLibrary.isActive && !agentMention.isActive && (
          <div className="absolute bottom-full start-0 w-full z-20">
            <CommandPalettePanel
              sections={palette.filteredSections}
              selectedSectionIndex={palette.selectedSectionIndex}
              selectedItemIndex={palette.selectedItemIndex}
              filterQuery={palette.filterQuery}
              onItemClick={palette.selectItem}
              onItemExecute={palette.handlePanelItemExecute}
              onClose={palette.closePanel}
            />
          </div>
        )}

        {/* Model switch panel */}
        {showModelSwitch && (
          <ModelSwitchOverlay
            autoSelectQuery={modelSwitchQuery}
            onClose={() => { setShowModelSwitch(false); setModelSwitchQuery(null); }}
          />
        )}

        {/* Schedule-send popover (from the Context section). Floats above the
            composer; pre-filled from the current draft. Closing it returns focus
            to the composer (the popover took focus for its message box). */}
        {showSchedulePopover && (
          <div className="absolute bottom-full start-0 w-full z-30 mb-2">
            <ScheduleSendPopover
              onClose={() => {
                setShowSchedulePopover(false);
                // Defer past unmount so focus lands on the composer, not a
                // node being torn down (matches the mode-panel restore pattern).
                setTimeout(() => textareaRef.current?.focus(), 0);
              }}
            />
          </div>
        )}

        {/* 드래그 오버 오버레이 */}
        <DragOverlay visible={isDragOver} />
        </>}
        editor={<>
          <HistoryNotice
            position={historyPosition}
            modified={isModified}
            guarded={isGuarded}
            hasDraft={hasDraft}
            liveText={liveText}
            isModifiedWith={isModifiedWith}
            otherEdits={otherEdits}
            onOpenHistory={openHistory}
          />
          {isHistoryOpen && (
            <HistoryModal
              entries={sends}
              edits={edits}
              currentKey={historySlot?.key ?? null}
              loadContent={contentOf}
              pictureOf={(id) => composerDraftStore.picture(id)}
              onRecall={(sendKey) => void recallFromHistory(sendKey)}
              onRevert={revertEdit}
              onClose={closeHistory}
            />
          )}
          {/* A click puts the caret somewhere else, which stands the guard down too. */}
          <div ref={placeholderRoomRef} onMouseDown={disarmGuard}>
          {placeholderMeasure}
          <RichInput
            ref={textareaRef}
            ime={ime}
            value={value}
            onChange={handleRichChange}
            onLiveText={liveText.set}
            onKeyDown={handleKeyDown}
            onKeyUp={(e) => {
              if (promptLibrary.isActive) promptLibrary.handleKeyUp(e);
            }}
            onBlur={disarmGuard}
            onPaste={handleRichPaste}
            placeholder={placeholder}
            disabled={disabled}
            ariaLabel={t('chatInput.ariaLabel')}
            highlightTokens={recipient ? [...pathTokens, recipient.token] : pathTokens}
            interimRange={dictation.interimRange}
            ghostText={suggestions.ghost}
            ghostHint={suggestions.ghost && !suggestions.touch ? t('chatInput.inputSuggestion.hint') : null}
          />
          </div>
        </>}
        aboveEditor={<>
        {/* 첨부 미리보기 */}
        <AttachmentPreview
          attachments={attachments}
          elements={pageElements}
          onRemoveElement={removePageElement}
          replies={pendingReplies}
          onRemoveReply={removePendingReply}
          onEditReply={updatePendingReply}
          uploads={uploads}
          onRemove={removeAttachment}
          onReorder={reorderAttachments}
          onCancelUpload={cancelUpload}
        />

        {/* 에러 메시지 */}
        {attachmentError && (
          <div className="px-3 pb-1.5 text-xs text-state-error-fg">
            {attachmentError}
          </div>
        )}
        </>}
        boxStart={
          <div className="ng-add flex">
            <AttachMenu
              followUp
              addFileAttachment={addFileAttachment}
              addFolderAttachment={addFolderAttachment}
              onSlashCommand={palette.handleSlashButtonClick}
            />
          </div>
        }
        boxEnd={<>
            {offersAcceptButton && (
              <div className="ng-accept flex">
                <AcceptSuggestionButton onAccept={() => { suggestions.accept(); }} className="ng-icon-button" />
              </div>
            )}
            <NextGenSendButton
              isActive={isActive}
              disabled={disabled}
              hasValue={hasValue}
              hasContent={composerHasContent}
              sendKey={returnSymbol(sendKeyLabel(appSettings))}
              onSubmit={() => submitComposer()}
              onStop={onStop}
            />
            <div className="ng-mic flex">
              {voiceEnabled && (
                <MicButton
                  icon={<NextGenMicIcon />}
                  state={dictation.state}
                  level={dictation.level}
                  micDenied={dictation.error?.micDenied}
                  unavailable={dictationUnavailable}
                  disabled={disabled}
                  shortcut={displayShortcut(voiceShortcut)}
                  onStart={() => void startDictation()}
                  onStop={() => void dictation.stop()}
                />
              )}
            </div>
        </>}
        barStart={<>
            {/* IDE 컨텍스트 태그: 현재 열린 파일/선택을 표시하고 포함 여부를 토글 */}
            <IdeSelectionTag />
        </>}
        barEnd={<>
            {/* 모델 태그는 좁아지면 말줄임된다(min-w-0 — 프레임이 준다, issue #217). */}
            <ModelTag suffix={<EffortSuffix />} />
            {/* Below `xs` the wrapper drops `relative` so the panel anchors to the whole composer (like the model
                panel) and can span its full width; wider, it stays a compact panel above the mode tag. */}
            <div className="ng-mode relative max-xs:static flex items-center" ref={modePanelRef}>
              {showModePanel && (
                <div className="absolute bottom-full end-0 max-xs:start-0 z-30 mb-2">
                  <ModeSelectPanel
                    modes={modeMenuOrder(availableModes)}
                    defaultMode={resolveConfiguredInputMode(claudeSettings.permissions?.defaultMode)}
                    currentMode={mode}
                    onSelect={(m) => { setInputMode(m); setShowModePanel(false); }}
                  />
                </div>
              )}
              <InputModeTag mode={mode} onClick={() => setShowModePanel((v) => !v)} />
            </div>
            <ContextWindowTag onClick={handleCompact} disabled={isStreaming} />
        </>}
      />
      {/* 첫 마이크 클릭에서 한 번만 뜨는 질문. 렌더 트리 최상단에 두는 이유는
          Portal로 그려지므로 위치가 레이아웃에 영향을 주지 않고, 인풋 내부에
          두면 컴포저가 조건부로 언마운트될 때 함께 사라지기 때문이다. */}
      {confirmDialog}
    </InputColumn>
  );
}
