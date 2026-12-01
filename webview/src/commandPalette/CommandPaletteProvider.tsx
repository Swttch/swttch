import { createContext, useContext, useMemo, useRef, ReactNode } from 'react';
import { useChatStreamContext } from '@/contexts/ChatStreamContext';
import { useChatInputState } from '@/contexts/ChatInputStateContext';
import { useSessionContext } from '@/contexts/SessionContext';
import { useCliConfig } from '@/contexts/CliConfigContext';
import { useCurrentModel } from '@/hooks/useCurrentModel';
import { useSessionMcp } from '@/hooks/queries/useSessionMcp';
import { isArchivedMark } from '@/components/SessionList/archive';
import { getModelEffortConfig } from '@/types/effort';
import { resolveModelInfo } from '@/types/models';
import { getAdapter } from '@/adapters';
import { Route } from '@/router';
import { openSettingsAt } from '@/utils/openSettingsAt';
import { useConfirmDialog } from '@/components/ConfirmDialog/useConfirmDialog';
import { useWorkflowState } from '@/contexts/WorkflowStateContext';
import { SWITCH_MODEL_EVENT } from '@/pages/ChatPage/ModelSwitchOverlay';
import { ROTATE_MODEL_EVENT } from '@/pages/ChatPage/ChatInput/ModelTag';
import { TOGGLE_SIDE_QUESTION_EVENT } from '@/contexts/SideQuestionContext';
import { isSideQuestionShortcut } from '@/components/SideQuestionModal/sideQuestionShortcut';
import { TOGGLE_HELP_EVENT } from '@/components/HelpModal/events';
import { isHelpShortcut } from '@/components/HelpModal/helpShortcut';
import { PanelSection } from '@/types/commandPalette';
import type { SlashCommandInfo } from '@/types/slashCommand';
import { CommandPaletteServices } from './types';
import { CommandPaletteRegistry } from './CommandPaletteRegistry';
import { KeyboardRegistry } from './KeyboardRegistry';
import { isNewTabShortcut } from './isNewTabShortcut';
import { isMac } from '@/config/environment';
import { applyModelCapabilityFlags } from './applyModelCapabilityFlags';
import { applyArchiveItemVisibility } from './applyArchiveItemVisibility';
import { isOpenInDesktopShortcut } from './openInDesktopShortcut';
import { isOpenDevToolsShortcut } from './devToolsShortcut';
import { ClientEnv, type RotateModelShortcutSettings } from '@/shared';
import { useSettingsOrNull } from '@/contexts/SettingsContext';
import { isRotateModelShortcut } from '@/utils/rotateModelShortcut';
import { confirmAndOpenSessionInDesktop } from '@/hooks/useOpenSessionInDesktop';
import { isArchiveShortcut, canToggleArchive, toggleArchiveOfOpenSession } from './archiveShortcut';
import { isDownloadLogShortcut } from './downloadLogShortcut';
import { downloadFrontendLogs } from '@/utils/downloadFrontendLogs';
import {
  ContextSection,
  ModelSection,
  CustomizeSection,
  SlashCommandsSection,
  SettingsSection,
  SupportSection,
  ClearCommand,
  UsageCommand,
  buildControlRequestCommands,
  CliPassthroughCommand,
  ModelSlashCommand,
  getContextItems,
  getModelItems,
  getCustomizeItems,
  getSettingsItems,
  getSupportItems,
} from './sections';

interface CommandPaletteRegistryContextValue {
  registry: CommandPaletteRegistry;
  keyboardRegistry: KeyboardRegistry;
  sections: PanelSection[];
}

const CommandPaletteRegistryContext = createContext<CommandPaletteRegistryContextValue | undefined>(undefined);

export function useCommandPaletteRegistry(): CommandPaletteRegistryContextValue {
  const context = useContext(CommandPaletteRegistryContext);
  if (!context) {
    throw new Error('useCommandPaletteRegistry must be used within a CommandPaletteProvider');
  }
  return context;
}

interface CommandPaletteProviderProps {
  children: ReactNode;
}

export function CommandPaletteProvider({ children }: CommandPaletteProviderProps) {
  const chatStream = useChatStreamContext();
  const chatInputState = useChatInputState();
  const session = useSessionContext();
  const { controlResponse } = useCliConfig();
  const { confirmDialog, confirm } = useConfirmDialog();
  const workflowState = useWorkflowState();
  const currentModel = useCurrentModel();
  const archivingAvailable = useSessionMcp().info?.installed != null;
  const currentSessionMark = session.sessions.find((s) => s.id === session.currentSessionId)?.sessionMark;
  const isCurrentArchived = isArchivedMark(currentSessionMark);
  // "Archive conversation" is offered only where it can do something: the session-management MCP is installed, the
  // open session is saved, and it is not archived yet.
  const showArchiveItem = archivingAvailable && session.currentSessionId != null && !isCurrentArchived;

  // The Effort and fast-mode rows only make sense on models that support
  // them. Rather than hiding them on unsupported models (e.g. Haiku), we
  // keep them visible but disabled with a hover tooltip explaining why —
  // matching the pattern already used for other disabled rows in the panel.
  // See applyModelCapabilityFlags for where this is applied to the built
  // sections.
  const supportsEffort = getModelEffortConfig(controlResponse, currentModel).supportsEffort;
  const models = controlResponse?.response?.response?.models ?? [];
  const supportsFastMode = resolveModelInfo(models, currentModel)?.supportsFastMode ?? false;

  // The next-model keys, as the settings say now. Absent settings read as the defaults.
  const appSettings = useSettingsOrNull()?.settings;
  const rotateModelSettingsRef = useRef<RotateModelShortcutSettings>({});
  rotateModelSettingsRef.current = (appSettings ?? {}) as RotateModelShortcutSettings;

  // Services ref - always points to current React state
  const servicesRef = useRef<CommandPaletteServices>({
    chatStream: {
      messages: chatStream.messages,
      isStreaming: chatStream.isStreaming,
      input: chatInputState.input,
      setInput: chatInputState.setInput,
      sendMessage: chatStream.sendMessage,
      runControlRequestCommand: chatStream.runControlRequestCommand,
      stop: chatStream.stop,
      continue: chatStream.continue,
      clearMessages: chatStream.clearMessages,
      resetStreamState: chatStream.resetStreamState,
      resetForSessionSwitch: chatStream.resetForSessionSwitch,
    },
    session: {
      currentSessionId: session.currentSessionId,
      sessionState: session.sessionState,
      workingDirectory: session.workingDirectory,
      inputMode: session.inputMode,

      setSessionState: session.setSessionState,
      resetToNewSession: session.resetToNewSession,
      nameSessionForDesktop: session.nameSessionForDesktop,
    },
    archive: {
      available: archivingAvailable,
      isCurrentArchived,
      setArchived: session.setSessionArchived,
    },
    adapter: {
      newTab: () => getAdapter().newTab(),
      openSettings: () => openSettingsAt(Route.SETTINGS_GENERAL),
      openTerminal: (workingDir) => getAdapter().openTerminal(workingDir),
    },
    ui: {
      confirm,
    },
    workflowState: {
      openPanel: workflowState.openPanel,
    },
  });

  // Update servicesRef on every render
  servicesRef.current = {
    chatStream: {
      messages: chatStream.messages,
      isStreaming: chatStream.isStreaming,
      input: chatInputState.input,
      setInput: chatInputState.setInput,
      sendMessage: chatStream.sendMessage,
      runControlRequestCommand: chatStream.runControlRequestCommand,
      stop: chatStream.stop,
      continue: chatStream.continue,
      clearMessages: chatStream.clearMessages,
      resetStreamState: chatStream.resetStreamState,
      resetForSessionSwitch: chatStream.resetForSessionSwitch,
    },
    session: {
      currentSessionId: session.currentSessionId,
      sessionState: session.sessionState,
      workingDirectory: session.workingDirectory,
      inputMode: session.inputMode,

      setSessionState: session.setSessionState,
      resetToNewSession: session.resetToNewSession,
      nameSessionForDesktop: session.nameSessionForDesktop,
    },
    archive: {
      available: archivingAvailable,
      isCurrentArchived,
      setArchived: session.setSessionArchived,
    },
    adapter: {
      newTab: () => getAdapter().newTab(),
      openSettings: () => openSettingsAt(Route.SETTINGS_GENERAL),
      openTerminal: (workingDir) => getAdapter().openTerminal(workingDir),
    },
    ui: {
      confirm,
    },
    workflowState: {
      openPanel: workflowState.openPanel,
    },
  };

  // Create registries once
  const { registry, keyboardRegistry } = useMemo(() => {
    const reg = new CommandPaletteRegistry(servicesRef);
    const keyboardReg = new KeyboardRegistry();

    // Register sections with their commands/items
    reg.registerSection(new ContextSection(), getContextItems());
    reg.registerSection(new ModelSection(), getModelItems());
    reg.registerSection(new CustomizeSection(), getCustomizeItems());
    reg.registerSection(new SlashCommandsSection(), [
      new ClearCommand(),
    ]);
    reg.registerSection(new SettingsSection(), getSettingsItems());
    reg.registerSection(new SupportSection(), getSupportItems());

    // Auto-register keyboard bindings from commands
    const bindings = reg.getKeyboardBindings();
    for (const binding of bindings) {
      keyboardReg.register({
        id: binding.id,
        match: binding.handler,
        execute: binding.execute,
      });
    }

    // Register non-command keyboard shortcuts
    keyboardReg.register({
      id: 'new-tab',
      match: (e: KeyboardEvent) => isNewTabShortcut(e, isMac()),
      execute: async () => {
        const newTabButton = document.getElementById('new-tab-button');
        if (newTabButton) newTabButton.click();
      },
    });

    keyboardReg.register({
      id: 'open-settings',
      match: (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && e.key === ',',
      execute: async () => {
        await openSettingsAt(Route.SETTINGS_GENERAL);
      },
    });

    // Cmd/Ctrl+/ toggles the help modal. Matched on either the typed character or
    // the physical key, so a layout that types '/' elsewhere still reaches it,
    // and ignored while held so the repeat does not flip it open and shut.
    keyboardReg.register({
      id: 'open-help',
      match: isHelpShortcut,
      execute: async () => {
        window.dispatchEvent(new CustomEvent(TOGGLE_HELP_EVENT));
      },
    });

    keyboardReg.register({
      id: 'open-model-menu',
      match: (e: KeyboardEvent) =>
        (e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'M' || e.key === 'm'),
      execute: async () => {
        window.dispatchEvent(new CustomEvent(SWITCH_MODEL_EVENT));
      },
    });

    // Which keys switch the model is a setting (issue #796): read through a ref so a changed setting
    // takes effect without registering the shortcut again.
    keyboardReg.register({
      id: 'rotate-model',
      match: (e: KeyboardEvent) => isRotateModelShortcut(e, rotateModelSettingsRef.current),
      execute: async () => {
        window.dispatchEvent(new CustomEvent(ROTATE_MODEL_EVENT));
      },
    });

    // Cmd/Ctrl+Shift+B opens and closes the side-question (`/btw`) window.
    keyboardReg.register({
      id: 'toggle-side-question',
      match: isSideQuestionShortcut,
      execute: async () => {
        window.dispatchEvent(new CustomEvent(TOGGLE_SIDE_QUESTION_EVENT));
      },
    });

    // Cmd/Ctrl+Option/Alt+A (the Claude desktop app's own archive keys) archives the open session, or brings it back when
    // it is archived. Matched only where it works, so elsewhere the keys are left alone.
    keyboardReg.register({
      id: 'toggle-archive-conversation',
      match: (e: KeyboardEvent) => isArchiveShortcut(e) && canToggleArchive(servicesRef.current),
      execute: async () => {
        await toggleArchiveOfOpenSession(servicesRef.current);
      },
    });

    // Cmd/Ctrl+Option/Alt+Shift+G saves this tab's front log to a file.
    keyboardReg.register({
      id: 'download-front-log',
      match: isDownloadLogShortcut,
      execute: async () => {
        await downloadFrontendLogs({
          messages: servicesRef.current.chatStream.messages,
          sessionId: servicesRef.current.session.currentSessionId,
        });
      },
    });

    // Cmd+Option+I opens the IDE's DevTools for this chat (macOS, inside an IDE only: a browser tab has its own, which
    // this leaves alone). The settings button does the same.
    keyboardReg.register({
      id: 'open-dev-tools',
      match: (e: KeyboardEvent) => isOpenDevToolsShortcut(e) && getAdapter().type !== ClientEnv.BROWSER,
      execute: async () => {
        await getAdapter().openDevTools();
      },
    });

    // Cmd/Ctrl+Option/Alt+Shift+O opens the open session in the Claude Desktop app, after a confirmation. Matched only
    // where the session is saved, so elsewhere the keys are left alone.
    keyboardReg.register({
      id: 'open-in-desktop',
      match: (e: KeyboardEvent) => isOpenInDesktopShortcut(e) && servicesRef.current.session.currentSessionId != null,
      execute: async () => {
        const sessionId = servicesRef.current.session.currentSessionId;
        if (sessionId) await confirmAndOpenSessionInDesktop(
          servicesRef.current.ui.confirm,
          sessionId,
          servicesRef.current.session.nameSessionForDesktop,
        );
      },
    });

    return { registry: reg, keyboardRegistry: keyboardReg };
  }, []);

  // Slash commands from CLI config (control_response)
  const commands = useMemo((): SlashCommandInfo[] => {
    return controlResponse?.response?.response?.commands ?? [];
  }, [controlResponse]);

  const sections = useMemo(() => {
    if (commands.length > 0) {
      // The CLI omits `/reload-plugins` and `/btw` from a stream-json session's
      // command list, so they never reach `commands` — list them ourselves and
      // run them over the control_request the CLI does accept (#270).
      const localCommands = [
        new ClearCommand(),
        new UsageCommand(),
        ...buildControlRequestCommands(),
      ];
      const localLabels: Set<string> = new Set(localCommands.map(c => c.label));
      const seen = new Set<string>();
      const dynamicCommands = commands
        .filter(cmd => {
          const normalized = cmd.name.startsWith('/') ? cmd.name : `/${cmd.name}`;
          if (localLabels.has(normalized) || seen.has(normalized)) return false;
          seen.add(normalized);
          return true;
        })
        .map((cmd, i) => {
          const normalized = cmd.name.startsWith('/') ? cmd.name : `/${cmd.name}`;
          // "/model" can't run in stream-json mode, so intercept it and drive
          // our own model switch instead of passing it to the CLI.
          return normalized === '/model'
            ? new ModelSlashCommand(cmd, 100 + i)
            : new CliPassthroughCommand(cmd, 100 + i);
        });
      const sortedCommands = [...localCommands, ...dynamicCommands]
        .sort((a, b) => a.label.localeCompare(b.label));
      sortedCommands.forEach((cmd, i) => { (cmd as { order: number }).order = i; });
      registry.registerSection(new SlashCommandsSection(), sortedCommands);
    }
    const built = registry.buildSections();
    return built.map((s) => applyArchiveItemVisibility(applyModelCapabilityFlags(s, { supportsEffort, supportsFastMode }), showArchiveItem));
  }, [registry, commands, supportsEffort, supportsFastMode, showArchiveItem]);

  const contextValue = useMemo<CommandPaletteRegistryContextValue>(
    () => ({ registry, keyboardRegistry, sections }),
    [registry, keyboardRegistry, sections],
  );

  return (
    <CommandPaletteRegistryContext.Provider value={contextValue}>
      {confirmDialog}
      {children}
    </CommandPaletteRegistryContext.Provider>
  );
}
