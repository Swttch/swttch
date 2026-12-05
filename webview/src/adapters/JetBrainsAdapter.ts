import { MessageType, ClientEnv } from '../shared';
import type { IdeAdapter } from './IdeAdapter';
import { getBridge } from '../api/bridge/Bridge';
import { assertFileOpened } from './openFileResult';
import { withWorkingDir } from '../router';
import { readWorkingDirFromUrl } from '@/contexts/workingDirParam';

/**
 * JetBrains IDE Adapter
 *
 * Communicates with the JetBrains IDE via WebSocket → Node.js backend → Kotlin RPC.
 * Opens new editor tabs, settings, and files within the IDE.
 */
export class JetBrainsAdapter implements IdeAdapter {
  readonly type = ClientEnv.JETBRAINS;
  readonly hostCancelsFrameNavigation = true;

  isReady(): boolean {
    return getBridge().isConnected;
  }

  async newTab(path?: string): Promise<void> {
    await getBridge().request(MessageType.NEW_TAB, path ? { path } : {});
    console.debug('[JetBrainsAdapter] Sent NEW_TAB via WebSocket bridge:', path ?? '(new conversation)');
  }

  async openTab(path: string, workingDir?: string): Promise<void> {
    // `workingDir` picks the IDE project window: the Kotlin side runs it through
    // findProjectByBasePath, so a session from another project lands where it
    // belongs instead of against whichever project asked. It also rides in the
    // address, because a tab opened without it looks for the session's transcript
    // under whichever directory the tab happens to start in and falls back to a
    // new conversation.
    await getBridge().request(MessageType.OPEN_TAB, { path: withWorkingDir(path, workingDir), workingDir });
    console.debug('[JetBrainsAdapter] Sent OPEN_TAB via WebSocket bridge:', path);
  }

  // An editor tab can only be opened by the IDE side, so this does not go
  // through the adapter at all — `useOpenDiffReview` asks the backend, which
  // asks the IDE. Present so the interface is satisfied and a caller that
  // reaches it does nothing rather than throwing.
  async openDiff(_toolUseId: string): Promise<void> {
    console.warn('[JetBrainsAdapter] openDiff() is a no-op; the backend opens the diff tab');
  }

  async openFile(filePath: string, line?: number, column?: number): Promise<void> {
    // Carry the project so the backend can resolve "open files with" per project
    // (issue #7). Read from the URL: openFile is called from many renderers that
    // do not thread the working directory down.
    const workingDir = readWorkingDirFromUrl();
    const res = await getBridge().request(MessageType.OPEN_FILE, {
      filePath,
      line,
      column,
      workingDir,
    });
    assertFileOpened(res, filePath);
    console.debug('[JetBrainsAdapter] Sent OPEN_FILE via WebSocket bridge:', filePath, line ?? '');
  }

  async openTerminal(workingDir: string): Promise<void> {
    await getBridge().request(MessageType.OPEN_TERMINAL, { workingDir });
    console.debug('[JetBrainsAdapter] Sent OPEN_TERMINAL via WebSocket bridge:', workingDir);
  }

  async openFileWithSystemApp(filePath: string): Promise<void> {
    const res = await getBridge().request(MessageType.OPEN_FILE_WITH_SYSTEM_APP, { filePath, workingDir: readWorkingDirFromUrl() });
    assertFileOpened(res, filePath);
  }

  async revealFile(filePath: string): Promise<void> {
    const res = await getBridge().request(MessageType.REVEAL_FILE, { filePath, workingDir: readWorkingDirFromUrl() });
    assertFileOpened(res, filePath);
  }

  async openDevTools(): Promise<void> {
    await getBridge().request(MessageType.OPEN_DEV_TOOLS, { workingDir: readWorkingDirFromUrl() });
    console.debug('[JetBrainsAdapter] Sent OPEN_DEV_TOOLS via WebSocket bridge');
  }

  async openUrl(url: string): Promise<void> {
    await getBridge().request(MessageType.OPEN_URL, { url });
    console.debug('[JetBrainsAdapter] Sent OPEN_URL via WebSocket bridge:', url);
  }

  async restartBackend(): Promise<void> {
    await getBridge().request(MessageType.RESTART_BACKEND);
    console.debug('[JetBrainsAdapter] Sent RESTART_BACKEND via WebSocket bridge');
  }
}
