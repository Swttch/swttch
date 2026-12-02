/**
 * Reading the long-lived token `claude setup-token` prints (#766).
 *
 * The screen is a terminal UI: the token sits on its own line, and the next line, "Store this
 * token securely…", follows after a cursor-movement sequence rather than a space. Removing the
 * escape sequences first (as one does to read a URL) glues the two together, and the token then
 * ends in "Store". That token is five characters too long, and `claude auth status` still calls
 * it valid, so the mistake only shows when a chat is sent with it.
 *
 * So the raw output is searched, and the token ends where its own characters end, at the first
 * escape or line break.
 */

const TOKEN_PATTERN = /sk-ant-oat01-[A-Za-z0-9_-]+/g;

/**
 * The token in [raw] terminal output, or null while it has not been printed completely. A
 * match that runs to the very end of what has arrived may still be growing, so it is only
 * accepted once a character that cannot belong to a token follows it.
 */
export function extractSetupToken(raw: string): string | null {
  let found: string | null = null;
  for (const match of raw.matchAll(TOKEN_PATTERN)) {
    const end = (match.index ?? 0) + match[0].length;
    if (end < raw.length) found = match[0];
  }
  return found;
}
