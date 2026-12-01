import type { HostClipboardContents } from '../core/types';
import type { CommitMessageShortcut } from '../shared';
/**
 * The view a request came from, for work that is about that view and no other.
 * `workingDir` picks the IDE window when several share this backend, `panelId`
 * the tab, and `viewId` the half of a split tab.
 */
export interface ViewAddress {
  workingDir?: string;
  panelId?: string;
  viewId?: string;
}

export interface Bridge {
  /**
   * [workingDir] is the project the request came from, so the "open files with"
   * setting can be resolved per project (global value when the project sets none).
   * Optional: callers with no project context still get the global behaviour.
   */
  openFile(path: string, line?: number, column?: number, workingDir?: string): Promise<void>;
  /** Hand [path] to the system's default app for its type. Rejects when it could not be opened. */
  openFileWithSystemApp(path: string): Promise<void>;
  /** Show [path] in the system's file manager, selected. Rejects when it could not be shown. */
  revealFile(path: string): Promise<void>;
  openDiff(params: {
    filePath: string;
    oldContent: string;
    newContent: string;
    toolUseId?: string;
    /** Session and request the IDE must quote when it reports the selection back. */
    sessionId?: string;
    controlRequestId?: string;
    /** False leaves "Allow all edits" out of the review: the CLI would ask again after it (#777). */
    sessionAllowHolds?: boolean;
  }): Promise<void>;
  /**
   * Open our own diff page in an editor tab, for a review the IDE's viewer is
   * not drawing.
   *
   * Carries only the tool call: the page fetches the change itself and answers
   * through the same messages it uses in a browser, so the IDE side stays a tab
   * opener and nothing more.
   */
  openDiffTab(params: { toolUseId: string }): Promise<void>;
  /** Close the tab opened by {@link openDiffTab}, once its request is answered. */
  closeDiffTab(params: { toolUseId: string }): Promise<void>;
  applyDiff(params: {
    filePath: string;
    newContent: string;
    toolUseId?: string;
  }): Promise<{ applied: boolean }>;
  rejectDiff(params: { toolUseId?: string }): Promise<void>;
  /**
   * Dismiss the review diff opened for a permission request once the user has
   * answered it — approve and deny alike. A no-op when that request never
   * opened one, so callers do not have to track which did.
   */
  closeDiff(params: { toolUseId: string }): Promise<void>;
  /**
   * Ask the IDE host to reload the given files from disk. Used after the CLI
   * edits files directly, so open editor tabs reflect the new content even when
   * the IDE's native filesystem watcher misses the change (e.g. on Windows).
   */
  refreshFiles(params: { paths: string[] }): Promise<void>;

  /**
   * Watch [filePath] for content changes and call [onChanged] when it moves.
   * Returns a function that stops watching.
   *
   * A Bridge capability rather than a backend detail because HOW a change is
   * noticed is exactly what differs per environment, and the backend must not
   * care which one it is talking to (#359):
   *
   *   JetBrains:  the IDE already maintains a VFS and publishes save events, so
   *               the bridge relays what the host knows.
   *   Standalone: there is no host, so the bridge watches the file itself.
   *
   * Declared here so a new environment cannot quietly ship without it. The
   * first cut of #359 wired the IDE path directly to the backend and skipped
   * this interface — which is precisely why standalone users had no detection
   * at all and nobody noticed until it was tried in a browser.
   *
   * Best-effort by contract: a watch that misses is a missed early warning, not
   * a lost file. The approval gate re-reads the file itself, so correctness
   * never depends on this firing.
   */
  watchFile(filePath: string, onChanged: () => void): Promise<() => void>;

  /**
   * Tell the host that the file under a pending review has moved, so whatever
   * surface is drawing that review can say so and offer to rebuild (#359).
   *
   * Sent to the BRIDGE as well as to the webview because the review may be
   * drawn by the host itself: with the IDE viewer chosen, the diff on screen is
   * the IDE's, and a webview-only message reaches nothing the reviewer is
   * looking at. Approving there was already safe — the gate is shared — but the
   * reviewer had no way to see why it stopped, or to get past it.
   *
   * Best-effort by contract, like the rest of this bridge: a host that cannot
   * show it logs and carries on. Correctness lives in the gate, not here.
   */
  notifyReviewBaseChanged(params: {
    toolUseId: string;
    filePath: string;
    /**
     * Why the review can no longer simply be approved.
     *
     * 'changed' — the file merely moved, so a refresh restates the proposal.
     * 'unreadable' — the file is gone; there is nothing to apply it to.
     * 'no-longer-applies' — the file is fine, but the edit no longer fits it,
     * so a refresh cannot rebuild and the reviewer has to ask Claude again.
     * The last two are NOT interchangeable: telling someone their file cannot
     * be read when it is perfectly readable sends them hunting for a problem
     * that does not exist.
     */
    reason: 'changed' | 'unreadable' | 'no-longer-applies';
    /** Whether the disk change lands under something the reviewer kept. */
    overlapsAccepted: boolean;
    /** True when an approval was refused, false when a save was merely noticed. */
    blockedApproval: boolean;
  }): Promise<void>;

  /**
   * Rebuild the host's own review against the file as it is now, and redraw it.
   *
   * The counterpart to the webview's Refresh button, for a review the host is
   * drawing. Carries the rebuilt change so the host does not have to ask for it
   * — it already has everything needed to reopen the diff.
   */
  redrawReview(params: {
    toolUseId: string;
    filePath: string;
    oldContent: string;
    newContent: string;
  }): Promise<void>;
  createSession(workingDir?: string): Promise<void>;
  /**
   * Open a tab of its own, whatever is open already.
   *
   * @param path the page it lands on; omit for a new conversation.
   */
  newTab(workingDir?: string, path?: string): Promise<void>;
  /**
   * Open the page at [path], or go to the tab that is already showing it.
   *
   * The one way into a page of its own (a session, a settings page, a sub-agent
   * run). Each environment keeps the promise in its own way: the IDE finds the
   * editor tab by the address it shows, and a browser reuses the tab it opened for
   * that address.
   *
   * @param path the page's address, e.g. '/sessions/<id>' or '/settings/sponsor'.
   * @param workingDir the project the tab belongs to; omit for the one this backend serves.
   */
  openTab(path: string, workingDir?: string): Promise<void>;
  /**
   * Name the tab identified by [panelId], or clear the name when [name] is
   * empty so the tab goes back to following its conversation title.
   *
   * The IDE side owns this value rather than the webview, because it has to
   * label a restored tab before that tab's webview has mounted — chat panels
   * are built lazily, so after a restart nothing would know the names until
   * each tab was clicked (issue #301).
   *
   * @param panelId the tab to name; the same id the IDE knows as its tab id.
   */
  setTabName(panelId: string, name: string): Promise<void>;
  openTerminal(workingDir: string): Promise<void>;
  /**
   * Open the IDE's embedded-browser DevTools for the chat webview, in its own
   * window. Offered from the settings screen only; no key is bound to it (see
   * MessageType.OPEN_DEV_TOOLS and issue #333).
   *
   * JetBrains mode only — the browser bridge rejects, since a browser already
   * has its own DevTools and there is no JCEF window for us to open.
   */
  openDevTools(view?: ViewAddress): Promise<void>;

  /**
   * Whether [openDevTools] can be used without harm (#690). The IDE answers false
   * where its DevTools window would suspend every embedded browser until a restart.
   * A host with nothing to open (the browser bridge) answers false.
   */
  getDevToolsAvailable(view?: ViewAddress): Promise<boolean>;

  /** The IDE keymap's shortcut for "Generate Commit Message" (#763). */
  getCommitMessageShortcut(workingDir?: string): Promise<CommitMessageShortcut>;

  /** Set that shortcut ("Meta+Alt+G") in the IDE keymap, or remove it with null. */
  setCommitMessageShortcut(shortcut: string | null, workingDir?: string): Promise<CommitMessageShortcut>;
  openUrl(url: string): Promise<void>;
  pickFiles(options: {
    mode: 'files' | 'folders' | 'both';
    multiple?: boolean;
  }): Promise<{ paths: string[] }>;
  /**
   * Ask the user where to put [contents] and write it there, answering with the
   * path written, or null when they cancelled.
   *
   * Every host implements this. "Put this somewhere I choose" means something
   * wherever the product runs, so it is not a no-op outside the IDE: JetBrains
   * shows the IDE's own save dialog, and standalone shows the platform's. A
   * user who exported their prompts in a browser tab and got nothing would have
   * lost the feature, not merely seen it degrade.
   */
  saveFile(options: {
    /** File name to offer, e.g. `prompts-20260913010203.json`. */
    suggestedName: string;
    /** The text to write, UTF-8. */
    contents: string;
  }): Promise<{ path: string | null }>;
  updatePlugin(): Promise<void>;
  requiresRestart(): Promise<boolean>;
  /**
   * Returns the IDE project root that contains [workingDir], or null when the
   * host has no IDE context (browser mode). The WebView uses this as the
   * ancestor cap in the working-directory dropdown so a user cannot navigate
   * above the IDE project they are inside.
   */
  getIdeRoot(workingDir?: string): Promise<string | null>;
  /**
   * Whether the host's own debug-log switch is on (issue #723).
   *
   * A Bridge capability because WHERE debug lines are recorded differs per
   * environment, and the "Debug Mode" setting has to stay one switch with the
   * place the user may also turn it on from:
   *
   *   JetBrains:  the DEBUG level of the plugin's log categories in idea.log, which
   *               the user can also change in the IDE's Debug Log Settings.
   *   Standalone: there is no host log; the backend's own log floor is the switch.
   *
   * Reads the live state, so a change made on the host's side is seen.
   */
  getDebugLogging(): Promise<boolean>;
  /** Turn the host's debug-log switch on or off. See [getDebugLogging]. */
  setDebugLogging(enabled: boolean): Promise<void>;
  /**
   * Whether a live IDE host is currently attached to this bridge. Only the
   * JetBrains bridge tracks IDE (Kotlin RPC) clients; the browser bridge has no
   * host and omits this. Used to route a browser client's `openFile` to the IDE
   * when one is connected, so the file opens in the editor at its line/column
   * instead of the OS default app.
   */
  isConnected?(): boolean;
  /**
   * Show a host-native desktop notification. Used for "agent needs your
   * attention" / "response complete" events when the webview cannot raise its
   * own browser notification (JCEF has no Notification API). In browser mode the
   * webview shows the notification itself, so this is a no-op there.
   *
   * [workingDir] routes the request to the IDE host serving that project root
   * when several IDEs share one backend; [panelId] then selects the exact panel
   * (session tab) inside that IDE so the notification — and its "Open session"
   * action — target the right tab.
   *
   * Returns whether the IDE balloon was shown (false when suppressed because the
   * user is viewing the session) and whether the IDE window was focused. The
   * caller raises a real OS notification when the IDE is NOT focused, since an
   * in-IDE balloon is hidden behind other apps then.
   *
   * [activateBundleId] is the macOS bundle identifier of the host. It is no
   * longer used to raise the IDE on click — {@link focusSession} does that, and
   * does it for the right window — but it still identifies the host to callers
   * that need to name it. Undefined off macOS and in browser mode.
   */
  showNotification(params: {
    title: string;
    body: string;
    workingDir?: string;
    panelId?: string;
  }): Promise<{ shown: boolean; ideFocused: boolean; activateBundleId?: string }>;

  /**
   * Bring the session the user just clicked a notification for to the front.
   *
   * Called when a desktop notification reports that its banner was clicked, so
   * the user lands back on the conversation that called them rather than on
   * whatever happened to be in front.
   *
   * Asking the host to raise ITSELF is the whole point. Letting the notifier
   * activate an app by bundle identifier was the previous design and it picked
   * `runningApplications(id).firstObject` — the wrong window whenever a user had
   * two projects open, and no window at all for a sandbox IDE that macOS does
   * not recognise as that app.
   *
   * [panelId] names the chat panel to reveal. Absent when the notification did
   * not belong to one, in which case raising the window alone is right.
   *
   * Every environment owes this, since "come back to the thing that called you"
   * means something everywhere. A host with no windows to raise is the only
   * case where doing nothing is the honest answer.
   */
  focusSession(params: { panelId?: string }): Promise<void>;

  /**
   * Put [text], what the user just selected on screen, into the Linux PRIMARY
   * selection: the buffer that a middle click pastes from, which fills as soon
   * as something is selected, without a copy.
   *
   * A Bridge capability because WHO fills that buffer differs per environment
   * (#513):
   *
   *   JetBrains:  the IDE's embedded browser used to fill it. From IDE 2026.2 the
   *               browser runs in a process of its own and does not, so a word
   *               selected in the chat reached no buffer at all. The host fills
   *               it, from the text the webview reports.
   *   Standalone: a real browser fills the buffer itself, exactly as it does for
   *               any other page, so there is nothing left to do. That makes the
   *               no-op honest: the question "would this user lose something
   *               without it" has the answer no.
   *
   * [workingDir] routes the request to the IDE host serving that project when
   * several IDEs share one backend; the buffer must be filled on the machine the
   * user is looking at.
   *
   * Best-effort by contract. Nothing is promised to the caller: a platform with
   * no such buffer (macOS, Windows) or a host that cannot reach it ignores the
   * request, and a selection that was not placed costs the user one copy.
   */
  setPrimarySelection(params: { text: string; workingDir?: string }): Promise<void>;

  /**
   * The text of the system's PRIMARY selection, which a middle click pastes: the
   * reading counterpart of [setPrimarySelection], for the same reason as
   * [getClipboard]. On a Wayland desktop the embedded browser can hold an old
   * selection, or none, while the IDE process reads the real one (#754).
   *
   *   JetBrains:  the host reads the selection the IDE itself uses.
   *   Standalone: a real browser pastes the selection correctly by itself, so
   *               there is nothing to answer, and a standalone user loses nothing.
   *
   * Null where there is no such buffer or it holds no text. Rejects when the host
   * cannot be asked.
   */
  getPrimarySelection(params: { workingDir?: string }): Promise<string | null>;

  /**
   * What is on the system clipboard right now: its text, and an image if it holds
   * one. Each is null when the clipboard has none of it.
   *
   * Asked when a paste reached the chat input with nothing on the webview's own
   * clipboard (#278). A Bridge capability because WHO can read the clipboard
   * differs per environment:
   *
   *   JetBrains:  on a Wayland desktop the embedded browser is a separate X11
   *               process, and the desktop hands the clipboard of a Wayland
   *               window (the IDE) to X11 programs only while one of THEM has
   *               the focus, so the browser sees an empty clipboard while the IDE
   *               process reads the real one. The host reads it for the webview.
   *   Standalone: a real browser reads its own clipboard, and its paste event
   *               carries what the user copied, so a request never reaches here
   *               with anything to find. The honest answer is "nothing", and a
   *               standalone user loses nothing without it.
   *
   * [workingDir] routes the request to the IDE host serving that project when
   * several IDEs share one backend; the clipboard to read is the one on the
   * machine the user is looking at.
   *
   * Best-effort by contract: a host that cannot reach the clipboard answers with
   * nothing, which costs the user one paste.
   */
  getClipboard(params: { workingDir?: string }): Promise<HostClipboardContents>;

  /**
   * Put text copied inside JCEF into the IDE's system clipboard.
   *
   * The writing counterpart of [getClipboard], for the same reason: on a Wayland desktop the embedded
   * browser is a separate X11 process, and what it writes lands in a clipboard of its own that the IDE
   * window and every other program never see.
   *
   *   JetBrains:  the host writes the clipboard the IDE itself uses.
   *   Standalone: a real browser writes the system clipboard itself, so there is nothing left to do.
   *               That makes the no-op honest: a standalone user loses nothing without it.
   *
   * [html] is the same selection as HTML, present when the copy came from a selection in the page. The
   * host puts both on the clipboard so a program that pastes formatting keeps it; text alone would
   * replace the formatted copy the browser had already made (#648).
   *
   * [workingDir] routes the request to the IDE host serving that project when several IDEs share one
   * backend. Rejects when the host could not place the text, so the webview can report the copy as
   * failed instead of letting the user paste something older.
   */
  setClipboard(params: { text: string; html?: string; workingDir?: string }): Promise<void>;
}
