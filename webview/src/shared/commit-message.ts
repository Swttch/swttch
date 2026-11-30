/** The longest "additional instructions" text the commit message settings keep and send to the model. */
export const COMMIT_MESSAGE_INSTRUCTIONS_MAX_LENGTH = 8_000;

/** What the IDE keymap holds for "Generate Commit Message" (#763). */
export interface CommitMessageShortcut {
  /** False when no IDE is there to ask, so there is no keymap. */
  available: boolean;
  /** The shortcut written the way the IDE writes it ("⌥⌘G"); null when none is set. */
  text: string | null;
  /** Names of other IDE actions bound to the same keys. */
  conflicts: string[];
}
