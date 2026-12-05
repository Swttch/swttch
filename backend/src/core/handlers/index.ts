import { getSessionsExistHandler, watchSessionsHandler } from './watchSessions';
import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { ClientEnv, MessageType } from '../../shared';
import { Claude } from '../claude';
import { sendMessageHandler } from './sendMessage';
import {
  queueMessageHandler,
  cancelQueuedMessageHandler,
  getQueuedMessagesHandler,
  mergeQueuedMessagesHandler,
  moveQueuedMessageHandler,
  steerQueuedMessageHandler,
  cancelPendingMessageHandler,
} from './queueMessage';
import { stopGenerationHandler } from './stopGeneration';
import { stopSessionHandler } from './stopSession';
import { sendControlRequestHandler } from './sendControlRequest';
import { startSessionHandler } from './startSession';
import { sessionChangeHandler } from './sessionChange';
import { sessionStartedHandler } from './sessionStarted';
import { toolResponseHandler } from './toolResponse';
import { elicitationResponseHandler } from './elicitationResponse';
import { getSessionsHandler } from './getSessions';
import { loadSessionHandler } from './loadSession';
import { loadPromptHistoryHandler } from './loadPromptHistory';
import { deleteSessionHandler } from './deleteSession';
import { updateSessionsEntrypointHandler } from './updateSessionsEntrypoint';
import { rewindCodeHandler } from './rewindCode';
import { forkSessionHandler } from './forkSession';
import { logDebug } from '../../logging/log-level';
import { renameSessionHandler } from './renameSession';
import { updateSessionDesktopTitleHandler } from './updateSessionDesktopTitle';
import { getAgentTranscriptHandler } from './getAgentTranscript';
import {
  watchBackgroundTaskOutputHandler,
  unwatchBackgroundTaskOutputHandler,
  loadEarlierBackgroundTaskOutputHandler,
} from './watchBackgroundTaskOutput';
import { getSettingsHandler } from './getSettings';
import { saveSettingsHandler } from './saveSettings';
import { getClaudeConfigDirHandler } from './getClaudeConfigDir';
import { traceEnvOriginHandler } from './traceEnvOrigin';
import { saveClaudeConfigDirHandler } from './saveClaudeConfigDir';
import { getTelemetryConsentHandler } from './getTelemetryConsent';
import { setTelemetryConsentHandler } from './setTelemetryConsent';
import { trackTelemetryConsentBannerHandler } from './trackTelemetryConsentBanner';
import { getVoicePromptHandler } from './getVoicePrompt';
import { setVoicePromptHandler } from './setVoicePrompt';
import { getAnnouncementsHandler } from './getAnnouncements';
import { dismissAnnouncementHandler } from './dismissAnnouncement';
import { getAnnouncementsEnabledHandler } from './getAnnouncementsEnabled';
import { setAnnouncementsEnabledHandler } from './setAnnouncementsEnabled';
import { getRunnerBestScoreHandler, setRunnerBestScoreHandler } from './runnerBestScore';
import { getWhatsNewHandler, setWhatsNewSeenHandler } from './whatsNew';
import {
  getOnboardingDismissedAtHandler,
  dismissOnboardingHandler,
} from './onboarding';
import { getSponsorUrlHandler } from './getSponsorUrl';
import { verifyLicenseHandler } from './verifyLicense';
import { getSponsorStatusHandler } from './getSponsorStatus';
import { deactivateLicenseHandler } from './deactivateLicense';
import { checkSponsorHandler } from './checkSponsor';
import {
  getSponsorDevicesHandler,
  removeSponsorDeviceHandler,
  getSponsorInvoicesHandler,
  cancelSponsorSubscriptionHandler,
} from './sponsorAccount';
import { getProjectsHandler } from './getProjects';
import { getMigrationStatusHandler } from './getMigrationStatus';
import { retryUnreadFoldersHandler } from './retryUnreadFolders';
import { retryMigrationsHandler } from './retryMigrations';
import { setProjectFavoriteHandler } from './projectFavorite';
import { deleteProjectHandler } from './deleteProject';
import { setProjectMetaHandler } from './projectMeta';
import { getUsageHandler } from './getUsage';
import { getUsageReportHandler } from './getUsageReport';
import { getAllUsageHandler } from './getAllUsage';
import { openFileHandler } from './openFile';
import { openFileWithSystemAppHandler, revealFileHandler } from './fileActions';
import { getDefaultBrowserHandler } from './defaultBrowser';
import { getFaviconHandler, getPageUrlHandler } from './pageUrl';
import { saveHtmlHandler, saveImageHandler } from './saveImage';
import { saveSentFileHandler } from './saveSentFile';
import { saveFrontendLogHandler } from './saveFrontendLog';
import { saveSentFilesHandler } from './saveSentFiles';
import { openDiffHandler } from './openDiff';
import { openDiffTabHandler } from './openDiffTab';
import { getDiffPreviewHandler } from './getDiffPreview';
import { resolveDiffHandler } from './resolveDiff';
import { refreshDiffPreviewHandler } from './refreshDiffPreview';
import { applyDiffHandler } from './applyDiff';
import { rejectDiffHandler } from './rejectDiff';
import { createSessionHandler } from './createSession';
import { newTabHandler } from './newTab';
import { openTabHandler } from './openTab';
import { setTabNameHandler } from './setTabName';
import { getPrimarySelectionHandler } from './getPrimarySelection';
import { setPrimarySelectionHandler } from './setPrimarySelection';
import { getClipboardHandler } from './getClipboard';
import { setClipboardHandler } from './setClipboard';
import { restartBackendHandler } from './restartBackend';
import { openTerminalHandler } from './openTerminal';
import { openDevToolsHandler } from './openDevTools';
import { getDevToolsAvailableHandler } from './getDevToolsAvailable';
import { getCommitMessageShortcutHandler, setCommitMessageShortcutHandler } from './commitMessageShortcut';
import { getVersionHandler } from './getVersion';
import { getCliUpdateInfoHandler } from './getCliUpdateInfo';
import { updateCliHandler } from './updateCli';
import {
  getCliAutoUpdateHandler,
  setCliAutoUpdateHandler,
  getNonessentialTrafficHandler,
  setNonessentialTrafficHandler,
} from './cliAutoUpdate';
import { installCcbHandler } from './installCcb';
import { uninstallCcbHandler } from './uninstallCcb';
import {
  startDictationHandler,
  sendDictationAudioHandler,
  stopDictationHandler,
  getDictationAvailabilityHandler,
  getExtendKitInfoHandler,
} from './dictation';
import { getSessionMcpInfoHandler, installSessionMcpHandler, setSessionArchivedHandler, setSessionParentHandler, uninstallSessionMcpHandler } from './sessionMcp';
import { startReadAloudHandler, stopReadAloudHandler, getReadAloudAvailabilityHandler, getReadAloudVoiceSettingsHandler } from './readAloud';
import { getCcbInstallHintHandler } from './getCcbInstallHint';
import { getAccountHandler } from './getAccount';
import { getAccountsHandler } from './getAccounts';
import { saveAccountHandler } from './saveAccount';
import { switchAccountHandler } from './switchAccount';
import { prepareAccountPoolRecoveryHandler } from './prepareAccountPoolRecovery';
import { deleteAccountHandler } from './deleteAccount';
import { updateAccountPoolsHandler } from './updateAccountPools';
import { updateAccountOrderHandler } from './updateAccountOrder';
import { reclaimSessionHandler } from './reclaimSession';
import {
  scheduleMessageHandler,
  cancelScheduledMessageHandler,
  updateScheduledMessageHandler,
  getScheduledMessagesHandler,
  scheduledMessageDeliveredHandler,
} from './scheduleMessage';
import { loginHandler } from './login';
import { submitLoginCodeHandler } from './submitLoginCode';
import {
  getProjectAccountsHandler, selectProjectAccountHandler, removeProjectAccountHandler, loginProjectAccountHandler,
  saveApiKeyHandler,   cancelProjectAccountIssue,
} from './projectAccount';
import { openUrlHandler } from './openUrl';
import { getFileContentHandler } from './getFileContent';
import { getAvailableTerminalsHandler } from './getAvailableTerminals';
import { getAvailableEditorsHandler } from './getAvailableEditors';
import { getDetectedCliPathHandler } from './getDetectedCliPath';
import { getDetectedNodePathHandler } from './getDetectedNodePath';
import { pickFilesHandler } from './pickFiles';
import { uploadFileChunkHandler } from './uploadFileChunk';
import { getFilePreviewHandler } from './getFilePreview';
import { getFileIconHandler } from './getFileIcon';
import { nativeDropFlushHandler } from './nativeDropFlush';
import { getPluginUpdatesHandler } from './getPluginUpdates';
import { updatePluginHandler } from './updatePlugin';
import { getClaudeSettingsHandler } from './getClaudeSettings';
import { saveClaudeSettingsHandler } from './saveClaudeSettings';
import { deletePermissionRuleHandler, getPermissionRulesHandler } from './permissionRules';
import { getSessionViewHandler, saveSessionViewHandler } from './sessionViews';
import { setModelHandler } from './setModel';
import { setEffortHandler } from './setEffort';
import { setPermissionModeHandler } from './setPermissionMode';
import { probeFableAvailabilityHandler } from './probeFableAvailability';
import { getWorkingDirHandler } from './getWorkingDir';
import { getIdeRootHandler } from './getIdeRoot';
import { getWorkingDirStatusHandler } from './getWorkingDirStatus';
import { tunnelStartHandler } from './tunnelStart';
import { tunnelStopHandler } from './tunnelStop';
import { getTunnelStatusHandler } from './getTunnelStatus';
import { getTunnelPrereqsHandler } from './getTunnelPrereqs';
import { issueTunnelPairingHandler } from './issueTunnelPairing';
import { issueLocalPairingHandler } from './issueLocalPairing';
import { installCloudflaredHandler } from './installCloudflared';
import { sleepGuardEnableHandler } from './sleepGuardEnable';
import { sleepGuardDisableHandler } from './sleepGuardDisable';
import { listProjectFilesHandler } from './listProjectFiles';
import { getCliConfigHandler } from './getCliConfig';
import { openFolderDialogHandler } from './openFolderDialog';
import { findBackgroundTaskOutputPathHandler } from './findBackgroundTaskOutputPathHandler';
import { listSystemSoundsHandler } from './listSystemSounds';
import { playSystemSoundHandler } from './playSystemSound';
import { playNotificationSoundHandler } from './playNotificationSound';
import { showNotificationHandler } from './showNotification';
import {
  bannerPersistenceHandler,
  openNotificationSettingsHandler,
} from './bannerPersistence';
import { clientInfoHandler } from './clientInfo';
import { clientErrorHandler } from './clientError';
import { panelFocusedHandler } from './panelFocused';
import { setCurrentChatHandler } from './setCurrentChat';
import { imageAttachedHandler } from './imageAttached';
import {
  getPromptsHandler,
  createPromptHandler,
  updatePromptHandler,
  deletePromptHandler,
  exportPromptsHandler,
  previewPromptImportHandler,
  importPromptsHandler,
  getPromptCategoriesHandler,
  createPromptCategoryHandler,
  renamePromptCategoryHandler,
  deletePromptCategoryHandler,
  reorderPromptsHandler,
  reorderPromptCategoriesHandler,
} from './prompts';
import { getSessionAssetsHandler } from './getSessionAssets';
import { getSessionSendsHandler } from './getSessionSends';
import { getComposerDraftHandler, saveComposerDraftHandler } from './composerDraft';
import { getSessionTailHandler } from './getSessionTail';
import { getSessionParentTitleHandler } from './getSessionParentTitle';
import { getDesktopSessionHandler } from './getDesktopSession';
import { searchSessionHandler } from './searchSession';
import { getSessionAssetDataHandler } from './getSessionAssetData';
import { getSessionOutputsHandler } from './getSessionOutputs';
import { getFileBytesHandler } from './getFileBytes';
import { getExtCapabilitiesHandler } from './getExtCapabilities';
import { runExtApiHandler } from './runExtApi';
import { getLinkPreviewHandler } from './getLinkPreview';
import { getSessionOutputDataHandler } from './getSessionOutputData';
import { assetActivityHandler } from './assetActivity';
import { sponsorGateActivityHandler } from './sponsorGateActivity';
import { getMcpServersHandler } from './getMcpServersHandler';
import { getContextUsageHandler } from './getContextUsageHandler';
import { getActiveSessionsHandler } from './getActiveSessions';
import {
  getSessionActivityHandler,
  markSessionReadHandler,
  reportSessionActivityHandler,
  reportPanelVisibilityHandler,
} from './sessionActivity';
import { getSessionHolderHandler, takeOverSessionHandler, cancelTakeOverSessionHandler } from './takeOverSession';
import { getMcpServerToolsHandler } from './getMcpServerToolsHandler';
import {
  reconnectMcpServerHandler,
  authenticateMcpServerHandler,
  clearMcpServerAuthHandler,
  setMcpServerEnabledHandler,
  submitMcpOauthCallbackUrlHandler,
  addMcpServerHandler,
  removeMcpServerHandler,
  searchMcpRegistryHandler,
} from './mcpActionsHandler';

export async function handleMessage(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  bridge: Bridge,
  bridges: Record<ClientEnv, Bridge>,
): Promise<void> {
  // One line per inbound message, and every one of them was recorded at ERROR
  // because stderr is the only channel the IDE reads (stdout carries the PORT
  // handshake). Routine traffic — GET_USAGE polls, PANEL_FOCUSED on every click —
  // made "filter the log by ERROR" meaningless. It belongs at DEBUG.
  logDebug('[node-backend]', `Received: ${message.type}`);

  // Project the active context's CLAUDE_CONFIG_DIR onto process.env up front, so every
  // handler that reads Claude data (sessions, projects) or spawns a child (claude/ccb)
  // resolves the right profile for this workingDir. Messages without a workingDir leave
  // the current context untouched — the project picker (getProjects) sets global itself,
  // and usage/account intentionally keep whatever context is already active. (#123)
  const ctxWorkingDir = (message.payload as { workingDir?: string } | undefined)?.workingDir;
  if (ctxWorkingDir) await Claude.applyConfigDir(ctxWorkingDir);

  switch (message.type) {
    case MessageType.SEND_MESSAGE:
      await sendMessageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.STOP_GENERATION:
      stopGenerationHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.STOP_SESSION:
      stopSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.START_SESSION:
      await startSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SESSION_CHANGE:
      sessionChangeHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SESSION_STARTED:
      sessionStartedHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.TOOL_RESPONSE:
      await toolResponseHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.ELICITATION_RESPONSE:
      elicitationResponseHandler(connectionId, message, connections);
      break;
    case MessageType.SEND_CONTROL_REQUEST:
      await sendControlRequestHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSIONS:
      await getSessionsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.LOAD_SESSION:
    case MessageType.LOAD_OLDER_MESSAGES:
    case MessageType.LOAD_NEWER_MESSAGES:
    case MessageType.LOAD_MESSAGES_AROUND:
      await loadSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.LOAD_PROMPT_HISTORY:
      await loadPromptHistoryHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.DELETE_SESSION:
      await deleteSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.UPDATE_SESSIONS_ENTRYPOINT:
      await updateSessionsEntrypointHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.REWIND_CODE:
      await rewindCodeHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.FORK_SESSION:
      await forkSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.RENAME_SESSION:
      await renameSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.UPDATE_SESSION_DESKTOP_TITLE:
      await updateSessionDesktopTitleHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_AGENT_TRANSCRIPT:
      await getAgentTranscriptHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.WATCH_BACKGROUND_TASK_OUTPUT:
      watchBackgroundTaskOutputHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.UNWATCH_BACKGROUND_TASK_OUTPUT:
      unwatchBackgroundTaskOutputHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.LOAD_EARLIER_BACKGROUND_TASK_OUTPUT:
      loadEarlierBackgroundTaskOutputHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SETTINGS:
      await getSettingsHandler(connectionId, message, connections, bridge, bridges);
      break;
    case MessageType.SAVE_SETTINGS:
      await saveSettingsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_CLAUDE_CONFIG_DIR:
      await getClaudeConfigDirHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SAVE_CLAUDE_CONFIG_DIR:
      await saveClaudeConfigDirHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_TELEMETRY_CONSENT:
      await getTelemetryConsentHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_TELEMETRY_CONSENT:
      await setTelemetryConsentHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.TRACK_TELEMETRY_CONSENT_BANNER:
      trackTelemetryConsentBannerHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_ANNOUNCEMENTS:
      await getAnnouncementsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.DISMISS_ANNOUNCEMENT:
      await dismissAnnouncementHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_ANNOUNCEMENTS_ENABLED:
      await getAnnouncementsEnabledHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_ANNOUNCEMENTS_ENABLED:
      await setAnnouncementsEnabledHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_RUNNER_BEST_SCORE:
      await getRunnerBestScoreHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_RUNNER_BEST_SCORE:
      await setRunnerBestScoreHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_WHATS_NEW:
      await getWhatsNewHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_WHATS_NEW_SEEN:
      await setWhatsNewSeenHandler(connectionId, message, connections, bridge);
      break;

    case MessageType.GET_ONBOARDING_DISMISSED_AT:
      await getOnboardingDismissedAtHandler(connectionId, message, connections, bridge);
      break;

    case MessageType.DISMISS_ONBOARDING:
      await dismissOnboardingHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SPONSOR_URL:
      await getSponsorUrlHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SPONSOR_STATUS:
      await getSponsorStatusHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.VERIFY_LICENSE:
      await verifyLicenseHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.DEACTIVATE_LICENSE:
      await deactivateLicenseHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CHECK_SPONSOR:
      await checkSponsorHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SPONSOR_DEVICES:
      await getSponsorDevicesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.REMOVE_SPONSOR_DEVICE:
      await removeSponsorDeviceHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SPONSOR_INVOICES:
      await getSponsorInvoicesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CANCEL_SPONSOR_SUBSCRIPTION:
      await cancelSponsorSubscriptionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_PROJECTS:
      await getProjectsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_MIGRATION_STATUS:
      await getMigrationStatusHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.RETRY_UNREAD_FOLDERS:
      await retryUnreadFoldersHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.RETRY_MIGRATIONS:
      await retryMigrationsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_PROJECT_FAVORITE:
      await setProjectFavoriteHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.DELETE_PROJECT:
      await deleteProjectHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_PROJECT_META:
      await setProjectMetaHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_USAGE:
      await getUsageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_USAGE_REPORT:
      await getUsageReportHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_ALL_USAGE:
      await getAllUsageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.OPEN_FILE:
      await openFileHandler(connectionId, message, connections, bridge, bridges);
      break;
    case MessageType.OPEN_FILE_WITH_SYSTEM_APP:
      await openFileWithSystemAppHandler(connectionId, message, connections, bridge, bridges);
      break;
    case MessageType.SAVE_IMAGE:
      await saveImageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SAVE_HTML:
      await saveHtmlHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SAVE_FRONTEND_LOG:
      await saveFrontendLogHandler(connectionId, message, connections, bridge);
      break;

    case MessageType.SAVE_SENT_FILE:
      await saveSentFileHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SAVE_SENT_FILES:
      await saveSentFilesHandler(connectionId, message, connections);
      break;
    case MessageType.GET_FAVICON:
      await getFaviconHandler(connectionId, message, connections);
      break;
    case MessageType.GET_PAGE_URL:
      await getPageUrlHandler(connectionId, message, connections);
      break;
    case MessageType.GET_DEFAULT_BROWSER:
      await getDefaultBrowserHandler(connectionId, message, connections);
      break;
    case MessageType.REVEAL_FILE:
      await revealFileHandler(connectionId, message, connections, bridge, bridges);
      break;
    case MessageType.OPEN_DIFF:
      await openDiffHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.OPEN_DIFF_TAB:
      await openDiffTabHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_DIFF_PREVIEW:
      await getDiffPreviewHandler(connectionId, message, connections);
      break;
    case MessageType.RESOLVE_DIFF:
      await resolveDiffHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.REFRESH_DIFF_PREVIEW:
      await refreshDiffPreviewHandler(connectionId, message, connections);
      break;
    case MessageType.APPLY_DIFF:
      await applyDiffHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.REJECT_DIFF:
      await rejectDiffHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CREATE_SESSION:
      await createSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.NEW_TAB:
      await newTabHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.OPEN_TAB:
      await openTabHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_TAB_NAME:
      await setTabNameHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_PRIMARY_SELECTION:
      await setPrimarySelectionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_PRIMARY_SELECTION:
      await getPrimarySelectionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_CLIPBOARD:
      await getClipboardHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_CLIPBOARD:
      await setClipboardHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.RESTART_BACKEND:
      restartBackendHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.OPEN_TERMINAL:
      await openTerminalHandler(connectionId, message, connections, bridge);
      break;

    case MessageType.GET_COMMIT_MESSAGE_SHORTCUT:
      await getCommitMessageShortcutHandler(connectionId, message, connections, bridge);
      break;

    case MessageType.SET_COMMIT_MESSAGE_SHORTCUT:
      await setCommitMessageShortcutHandler(connectionId, message, connections, bridge);
      break;

    case MessageType.OPEN_DEV_TOOLS:
      await openDevToolsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_DEV_TOOLS_AVAILABLE:
      await getDevToolsAvailableHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_VERSION:
      await getVersionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_CLI_UPDATE_INFO:
      await getCliUpdateInfoHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.UPDATE_CLI:
      await updateCliHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_CLI_AUTO_UPDATE:
      await getCliAutoUpdateHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_CLI_AUTO_UPDATE:
      await setCliAutoUpdateHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_NONESSENTIAL_TRAFFIC:
      await getNonessentialTrafficHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_NONESSENTIAL_TRAFFIC:
      await setNonessentialTrafficHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.UNINSTALL_CCB:
      await uninstallCcbHandler(connectionId, message, connections, bridge);
      break;

    case MessageType.INSTALL_CCB:
      await installCcbHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_CCB_INSTALL_HINT:
      await getCcbInstallHintHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.START_DICTATION:
      await startDictationHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SEND_DICTATION_AUDIO:
      await sendDictationAudioHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.STOP_DICTATION:
      await stopDictationHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_DICTATION_AVAILABILITY:
      await getDictationAvailabilityHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.START_READ_ALOUD:
      await startReadAloudHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.STOP_READ_ALOUD:
      await stopReadAloudHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_READ_ALOUD_VOICE_SETTINGS:
      await getReadAloudVoiceSettingsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_READ_ALOUD_AVAILABILITY:
      await getReadAloudAvailabilityHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSION_MCP_INFO:
      await getSessionMcpInfoHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.INSTALL_SESSION_MCP:
      await installSessionMcpHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_SESSION_ARCHIVED:
      await setSessionArchivedHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_SESSION_PARENT:
      await setSessionParentHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.UNINSTALL_SESSION_MCP:
      await uninstallSessionMcpHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_EXTEND_KIT_INFO:
      await getExtendKitInfoHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_VOICE_PROMPT:
      await getVoicePromptHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_VOICE_PROMPT:
      await setVoicePromptHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.TRACE_ENV_ORIGIN:
      await traceEnvOriginHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_ACCOUNT:
      await getAccountHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_ACCOUNTS:
      await getAccountsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SAVE_ACCOUNT:
      await saveAccountHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SWITCH_ACCOUNT:
      await switchAccountHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.PREPARE_ACCOUNT_POOL_RECOVERY:
      await prepareAccountPoolRecoveryHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.DELETE_ACCOUNT:
      await deleteAccountHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.UPDATE_ACCOUNT_POOLS:
      await updateAccountPoolsHandler(connectionId, message, connections, bridge);
      break;

    case MessageType.UPDATE_ACCOUNT_ORDER:
      await updateAccountOrderHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.RECLAIM_SESSION:
      await reclaimSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.QUEUE_MESSAGE:
      await queueMessageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CANCEL_QUEUED_MESSAGE:
      await cancelQueuedMessageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_QUEUED_MESSAGES:
      await getQueuedMessagesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.MERGE_QUEUED_MESSAGES:
      await mergeQueuedMessagesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.MOVE_QUEUED_MESSAGE:
      await moveQueuedMessageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.STEER_QUEUED_MESSAGE:
      await steerQueuedMessageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CANCEL_PENDING_MESSAGE:
      await cancelPendingMessageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SCHEDULE_MESSAGE:
      await scheduleMessageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CANCEL_SCHEDULED_MESSAGE:
      await cancelScheduledMessageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.UPDATE_SCHEDULED_MESSAGE:
      await updateScheduledMessageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SCHEDULED_MESSAGES:
      await getScheduledMessagesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SCHEDULED_MESSAGE_DELIVERED:
      await scheduledMessageDeliveredHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.LOGIN:
      await loginHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_PROJECT_ACCOUNTS:
      await getProjectAccountsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SELECT_PROJECT_ACCOUNT:
      await selectProjectAccountHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.REMOVE_PROJECT_ACCOUNT:
      await removeProjectAccountHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.LOGIN_PROJECT_ACCOUNT:
      await loginProjectAccountHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SAVE_API_KEY:
      await saveApiKeyHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CANCEL_PROJECT_ACCOUNT:
      cancelProjectAccountIssue(connectionId);
      break;
    case MessageType.SUBMIT_LOGIN_CODE:
      submitLoginCodeHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.OPEN_URL:
      await openUrlHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_AVAILABLE_TERMINALS:
      await getAvailableTerminalsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_AVAILABLE_EDITORS:
      await getAvailableEditorsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_DETECTED_CLI_PATH:
      await getDetectedCliPathHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_DETECTED_NODE_PATH:
      await getDetectedNodePathHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.PICK_FILES:
      await pickFilesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_FILE_ICON:
      await getFileIconHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_FILE_PREVIEW:
      await getFilePreviewHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_FILE_CONTENT:
      await getFileContentHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.UPLOAD_FILE_CHUNK:
      await uploadFileChunkHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.NATIVE_DROP_FLUSH:
      await nativeDropFlushHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_PLUGIN_UPDATES:
      await getPluginUpdatesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.UPDATE_PLUGIN:
      await updatePluginHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_CLAUDE_SETTINGS:
      await getClaudeSettingsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SAVE_CLAUDE_SETTINGS:
      await saveClaudeSettingsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSION_VIEW:
      await getSessionViewHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SAVE_SESSION_VIEW:
      await saveSessionViewHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_PERMISSION_RULES:
      await getPermissionRulesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.DELETE_PERMISSION_RULE:
      await deletePermissionRuleHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_MODEL:
      setModelHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_EFFORT:
      await setEffortHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_PERMISSION_MODE:
      setPermissionModeHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.PROBE_FABLE_AVAILABILITY:
      void probeFableAvailabilityHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_WORKING_DIR:
      getWorkingDirHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_WORKING_DIR_STATUS:
      await getWorkingDirStatusHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_IDE_ROOT:
      await getIdeRootHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.TUNNEL_START:
      await tunnelStartHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.TUNNEL_STOP:
      await tunnelStopHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_TUNNEL_STATUS:
      await getTunnelStatusHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_TUNNEL_PREREQS:
      await getTunnelPrereqsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.ISSUE_TUNNEL_PAIRING:
      await issueTunnelPairingHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.ISSUE_LOCAL_PAIRING:
      await issueLocalPairingHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.INSTALL_CLOUDFLARED:
      await installCloudflaredHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SLEEP_GUARD_ENABLE:
      await sleepGuardEnableHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SLEEP_GUARD_DISABLE:
      await sleepGuardDisableHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.LIST_PROJECT_FILES:
      await listProjectFilesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_CLI_CONFIG:
      await getCliConfigHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.OPEN_FOLDER_DIALOG:
      await openFolderDialogHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.FIND_BG_TASK_OUTPUT_PATH:
      await findBackgroundTaskOutputPathHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.LIST_SYSTEM_SOUNDS:
      await listSystemSoundsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.PLAY_SYSTEM_SOUND:
      await playSystemSoundHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.PLAY_NOTIFICATION_SOUND:
      await playNotificationSoundHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SHOW_NOTIFICATION:
      await showNotificationHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_BANNER_PERSISTENCE:
      await bannerPersistenceHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.OPEN_NOTIFICATION_SETTINGS:
      await openNotificationSettingsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CLIENT_INFO:
      clientInfoHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CLIENT_ERROR:
      clientErrorHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.PANEL_FOCUSED:
      panelFocusedHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_CURRENT_CHAT:
      await setCurrentChatHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.IMAGE_ATTACHED:
      imageAttachedHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_PROMPTS:
      await getPromptsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CREATE_PROMPT:
      await createPromptHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.UPDATE_PROMPT:
      await updatePromptHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.DELETE_PROMPT:
      await deletePromptHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.EXPORT_PROMPTS:
      await exportPromptsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.PREVIEW_PROMPT_IMPORT:
      await previewPromptImportHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.IMPORT_PROMPTS:
      await importPromptsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_PROMPT_CATEGORIES:
      await getPromptCategoriesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CREATE_PROMPT_CATEGORY:
      await createPromptCategoryHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.RENAME_PROMPT_CATEGORY:
      await renamePromptCategoryHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.DELETE_PROMPT_CATEGORY:
      await deletePromptCategoryHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.REORDER_PROMPTS:
      await reorderPromptsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.REORDER_PROMPT_CATEGORIES:
      await reorderPromptCategoriesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSION_ASSETS:
      await getSessionAssetsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSION_ASSET_DATA:
      await getSessionAssetDataHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_LINK_PREVIEW:
      await getLinkPreviewHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_EXT_CAPABILITIES:
      await getExtCapabilitiesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.RUN_EXT_API:
      await runExtApiHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_FILE_BYTES:
      await getFileBytesHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSION_OUTPUTS:
      await getSessionOutputsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSION_OUTPUT_DATA:
      await getSessionOutputDataHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSION_SENDS:
      await getSessionSendsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_COMPOSER_DRAFT:
      await getComposerDraftHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SAVE_COMPOSER_DRAFT:
      await saveComposerDraftHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSION_TAIL:
      await getSessionTailHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSION_PARENT_TITLE:
      await getSessionParentTitleHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_DESKTOP_SESSION:
      await getDesktopSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SEARCH_SESSION:
      await searchSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.ASSET_ACTIVITY:
      assetActivityHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SPONSOR_GATE_ACTIVITY:
      sponsorGateActivityHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_CONTEXT_USAGE:
      await getContextUsageHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_MCP_SERVERS:
      await getMcpServersHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_ACTIVE_SESSIONS:
      await getActiveSessionsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSION_ACTIVITY:
      getSessionActivityHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSION_HOLDER:
      await getSessionHolderHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.TAKE_OVER_SESSION:
      await takeOverSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CANCEL_TAKE_OVER_SESSION:
      cancelTakeOverSessionHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.MARK_SESSION_READ:
      markSessionReadHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.WATCH_SESSIONS:
      await watchSessionsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_SESSIONS_EXIST:
      await getSessionsExistHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.REPORT_SESSION_ACTIVITY:
      reportSessionActivityHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.REPORT_PANEL_VISIBILITY:
      reportPanelVisibilityHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.RECONNECT_MCP_SERVER:
      await reconnectMcpServerHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.AUTHENTICATE_MCP_SERVER:
      await authenticateMcpServerHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.CLEAR_MCP_SERVER_AUTH:
      await clearMcpServerAuthHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SET_MCP_SERVER_ENABLED:
      await setMcpServerEnabledHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SUBMIT_MCP_OAUTH_CALLBACK_URL:
      await submitMcpOauthCallbackUrlHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.ADD_MCP_SERVER:
      await addMcpServerHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.REMOVE_MCP_SERVER:
      await removeMcpServerHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.SEARCH_MCP_REGISTRY:
      await searchMcpRegistryHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.GET_MCP_SERVER_TOOLS:
      await getMcpServerToolsHandler(connectionId, message, connections, bridge);
      break;
    case MessageType.HEARTBEAT:
      // The client answering the backend's beat. Its only job was to arrive:
      // the liveness tracker counts any frame on the socket as a sign of life
      // (backend/src/ws/connection-heartbeat.ts), which is what keeps a client
      // behind a hop that drops WebSocket control frames from being mistaken
      // for one that vanished. Named here so it is not logged as unknown.
      break;
    default:
      console.error('[node-backend]', `Unknown message type: ${message.type}`);
  }
}
