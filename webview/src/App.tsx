import { reportTitleToParent } from '@/components/FilePreviewPane/pageFrame';
import { useState, useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AppProviders } from './contexts';
import { I18nLocaleSync } from './i18n/I18nLocaleSync';
import { ChatPage, SettingsPage, SettingsOverlay, SwitchAccountPage, ProjectSelectorPage, SessionPanelPage, DiffPage, RunPage } from './pages';
import { AccountUsageModal } from './components/AccountUsageModal';
import { useUsageStreamRefresh } from './hooks/useUsageStreamRefresh';
import { TunnelModal } from './components/TunnelModal';
import { AssetsModal } from './components/AssetsModal';
import { RenameTabDialog } from './components/RenameTabDialog';
import { useTabRenamePrompt } from './hooks/useTabRenamePrompt';
import { ForbiddenNotice } from './components/ForbiddenNotice';
import { isLoopbackHostname, isRemoteBlocked } from './api/bridge/authToken';
import { usePairingStatus } from './hooks/usePairingStatus';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useTopBar } from './contexts/TopBarContext';
import { useZoomControls } from './hooks/useZoomControls';
import { useCaretBoundaryKeys } from './hooks/useCaretBoundaryKeys';
import { useEmacsTextKeys } from './hooks/useEmacsTextKeys';
import { useEditHistoryCommands } from './hooks/useEditHistoryCommands';
import { useHostFieldPaste } from './hooks/useHostFieldPaste';
import { watchMiddleClicks } from './utils/middleClickPaste';
import { ZoomIndicator } from './components/ZoomIndicator';
import { HelpModalHost } from './components/HelpModal';
import { LinkMenu } from './components/LinkMenu';
import { useCycleTranscriptViewMode } from './pages/ChatPage/transcript/useCycleTranscriptViewMode';
import { TranscriptViewDefaultOffer } from './pages/ChatPage/transcript/TranscriptViewDefaultOffer';
import { usePanelFocusReporter } from './hooks/usePanelFocusReporter';
import { useReportCurrentChat } from './hooks/useReportCurrentChat';
import { usePrimarySelectionReporter } from './hooks/usePrimarySelectionReporter';
import { useClipboardReporter } from './hooks/useClipboardReporter';
import { useSettingsOverlayNavigation } from './hooks/useSettingsOverlayNavigation';
import { useNotificationSoundMigration } from './hooks/useNotificationSound';
import { OPEN_ACCOUNT_USAGE_EVENT } from './commandPalette/sections/model/AccountUsageItem';
import { OPEN_TUNNEL_EVENT, OPEN_ASSETS_EVENT } from './pages/ChatPage/SessionHeader/dock/actions';
import { isDev } from './config/environment';
import 'katex/dist/katex.min.css';

function AppContent() {
  useKeyboardShortcuts();
  // Toasts drop in under the top bar, or at the top edge when it is hidden.
  const { topBarHeight } = useTopBar();
  // CmdOrCtrl +/-/0 and CmdOrCtrl + wheel scale the whole UI (issue #169).
  useZoomControls();
  // Cmd+Arrow moves the caret to the line's or text's edge in every text field.
  // JCEF's off-screen rendering drops the macOS binding these keys rely on.
  useCaretBoundaryKeys();
  // The macOS Ctrl+letter text keys (Ctrl+A/E, Ctrl+K/Y and the rest) move the
  // caret and edit the macOS way. Under the same rendering the page sees every
  // Ctrl+letter as Ctrl+A, so the IDE names the letter instead.
  useEmacsTextKeys();
  useEditHistoryCommands();
  // Pastes into plain text fields are finished from the IDE's clipboard (Wayland).
  useHostFieldPaste();
  // A middle-click paste takes the selection, so those pastes are told apart.
  useEffect(() => watchMiddleClicks(document), []);
  // Ctrl+Alt+I cycles the Transcript view of the session on screen, wherever the focus is.
  const viewOffer = useCycleTranscriptViewMode();
  // Tell the backend which panel is active so panel-scoped pushes route here.
  usePanelFocusReporter();
  // And which chat screen is, so a change of a default applies to it.
  useReportCurrentChat();
  // The IDE's embedded browser (2026.2+) no longer fills the Linux PRIMARY
  // selection, so what the user selects is reported for the host to fill it.
  usePrimarySelectionReporter();
  // JCEF owns a separate browser clipboard process, so report copies to the IDE host.
  useClipboardReporter();
  // The CLI reports the usage windows as a turn runs; take them instead of polling.
  useUsageStreamRefresh();
  // Lets non-React callers (toasts, palette items) open settings as an overlay.
  useSettingsOverlayNavigation();
  // Carries a notification sound picked before the setting moved into the
  // plugin settings file. Runs here, not in the settings row, so a user who
  // never opens settings keeps the sound they already chose.
  useNotificationSoundMigration();
  // The IDE's "Rename Session..." tab menu asks us to prompt; it cannot draw a
  // usable field over the browser itself.
  const tabRename = useTabRenamePrompt();
  const [isAccountUsageOpen, setIsAccountUsageOpen] = useState(false);
  // Owned here rather than by the dock icon: the same item can be triggered from
  // the ⋮ overflow menu, and that row unmounts the moment the menu closes.
  const [isTunnelOpen, setIsTunnelOpen] = useState(false);
  const [isAssetsOpen, setIsAssetsOpen] = useState(false);
  const location = useLocation();
  const backgroundLocation = location.state?.backgroundLocation;

  // Shown inside the Browser pane's frame, the page tells its tab the title it has as it changes.
  useEffect(() => reportTitleToParent(), []);

  useEffect(() => {
    const handler = () => setIsAccountUsageOpen(true);
    window.addEventListener(OPEN_ACCOUNT_USAGE_EVENT, handler);
    return () => window.removeEventListener(OPEN_ACCOUNT_USAGE_EVENT, handler);
  }, []);

  useEffect(() => {
    const handler = () => setIsTunnelOpen(true);
    window.addEventListener(OPEN_TUNNEL_EVENT, handler);
    return () => window.removeEventListener(OPEN_TUNNEL_EVENT, handler);
  }, []);

  useEffect(() => {
    const handler = () => setIsAssetsOpen(true);
    window.addEventListener(OPEN_ASSETS_EVENT, handler);
    return () => window.removeEventListener(OPEN_ASSETS_EVENT, handler);
  }, []);

  return (
    <>
      <I18nLocaleSync />
      <ZoomIndicator />
      <HelpModalHost />
      <LinkMenu />
      <TranscriptViewDefaultOffer {...viewOffer} />
      {isDev() && <div className="fixed w-full top-0 border-t-2 border-t-fuchsia-500 z-50" />}
      <Routes location={backgroundLocation ?? location}>
        <Route path="/" element={<ProjectSelectorPage />} />
        <Route path="/sessions/new" element={<ChatPage />} />
        <Route path="/sessions/:current_session_id" element={<ChatPage />} />
        <Route path="/session-panel" element={<SessionPanelPage />} />
        {/* Its own window (IDE editor tab or browser tab), so it sits beside the
            chat rather than inside it — see DiffPage. */}
        <Route path="/diff/:tool_use_id" element={<DiffPage />} />
        {/* The run of one background task, in a tab of its own or as this tab's page — see RunPage. */}
        <Route path="/runs/:session_id/:tool_use_id" element={<RunPage />} />
        <Route path="/settings" element={<Navigate to="/settings/general" replace />} />
        <Route path="/settings/*" element={<SettingsPage />} />
        <Route path="/switch-account" element={<SwitchAccountPage />} />
        <Route path="*" element={<Navigate to="/sessions/new" replace />} />
      </Routes>

      {backgroundLocation && (
        <SettingsOverlay>
          <Routes>
            <Route path="/settings/*" element={<SettingsPage asOverlay />} />
          </Routes>
        </SettingsOverlay>
      )}

      {isAccountUsageOpen && (
        <AccountUsageModal onClose={() => setIsAccountUsageOpen(false)} />
      )}

      {isTunnelOpen && <TunnelModal onClose={() => setIsTunnelOpen(false)} />}
      {isAssetsOpen && <AssetsModal onClose={() => setIsAssetsOpen(false)} />}
      {tabRename.initialName !== null && (
        <RenameTabDialog
          initialName={tabRename.initialName}
          onConfirm={tabRename.confirm}
          onCancel={tabRename.cancel}
        />
      )}

      {/* Remote-device pairing failure (expired/locked/unreachable ?pair= code):
          shows "rescan the QR" instead of a silent 401 reconnect loop. Renders
          nothing in normal local use. */}
      <Toaster
        position="top-center"
        containerStyle={{ top: topBarHeight }}
        toastOptions={{
          style: {
            background: 'var(--surface-raised)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border-default)',
            boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
            fontSize: '0.8461rem',
            padding: '8px 12px',
          },
          success: {
            iconTheme: {
              primary: 'var(--state-success-fg)',
              secondary: 'var(--surface-raised)',
            },
          },
        }}
      />
    </>
  );
}

function App() {
  // Access is blocked when EITHER the device is an unpaired remote (a tunnel URL
  // with no `?pair=` code) OR a pairing attempt did not succeed for any reason
  // (expired / wrong / rate-limited / unreachable). usePairingStatus makes this
  // reactive so a pairing that fails after mount flips us to the block. A LOCAL
  // transient disconnect is NEVER blocked (isRemoteBlocked stays false).
  //
  // A failed pairing only blocks a REMOTE device. Locally the launcher owns the
  // page and a failure means "this panel could not redeem the code", not "this
  // device may not connect" — as when the IDE restores a split and both panes
  // race for the same single-use code (#302). Blocking there stranded a pane on
  // "403 · Forbidden" telling the user to scan a QR, on localhost. Local panels
  // keep reconnecting instead, which is the same treatment a transient backend
  // outage already gets.
  const { state: pairingState } = usePairingStatus();
  const blocked = isRemoteBlocked() || (pairingState === 'failed' && !isLoopbackHostname(window.location.hostname));

  // Render ONLY the hard "403" block on an EMPTY template — do NOT mount the app
  // providers, router, or chat UI (nothing to connect, nothing leaking behind).
  if (blocked) {
    return <ForbiddenNotice />;
  }

  return (
    <ErrorBoundary>
      <AppProviders>
        <AppContent />
      </AppProviders>
    </ErrorBoundary>
  );
}

export default App;
