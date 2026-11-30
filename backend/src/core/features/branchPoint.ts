import { readFile } from 'fs/promises';
import { basename, dirname, join } from 'path';

const SAFE_SESSION_ID = /^[a-zA-Z0-9_-]+$/;

/** A branch carries the entries it shares with its origin for good, so where they part is looked for once. */
const found = new Map<string, string>();

interface Entry {
  uuid?: unknown;
  timestamp?: unknown;
}

function entriesOf(text: string): Entry[] {
  return text.split('\n').flatMap((line) => {
    try {
      const entry: unknown = JSON.parse(line);
      return entry !== null && typeof entry === 'object' ? [entry as Entry] : [];
    } catch {
      return [];
    }
  });
}

/**
 * When `sessionId` was branched from `originId`: the time of the last entry the two conversations share, or null when
 * they share none. Entries keep their uuid in a branch, whether the app copied the lines or the CLI forked the
 * session (which rewrites the session id on them).
 */
async function lastSharedEntryAt(projectDir: string, sessionId: string, originId: string): Promise<string | null> {
  const key = join(projectDir, `${sessionId}<${originId}`);
  const known = found.get(key);
  if (known) return known;
  let own: string;
  let origin: string;
  try {
    [own, origin] = await Promise.all(
      [sessionId, originId].map((id) => readFile(join(projectDir, `${id}.jsonl`), 'utf-8')),
    );
  } catch {
    return null;
  }
  const inOrigin = new Set(entriesOf(origin).map((entry) => entry.uuid).filter((uuid) => typeof uuid === 'string'));
  const shared = entriesOf(own)
    .reverse()
    .find((entry) => inOrigin.has(entry.uuid as string) && typeof entry.timestamp === 'string');
  if (!shared) return null;
  found.set(key, shared.timestamp as string);
  return shared.timestamp as string;
}

/**
 * A branched conversation carries its agent calls but not their records, so it reads the one kept by the conversation
 * it came from. That record goes on being written after the branch (the agent may be woken again there), which the
 * branch never saw: these are the lines it is shown, up to the first written after the two parted (#782).
 *
 * Every line is returned as it is when the record is the viewing session's own, or when where they parted is unknown.
 */
export async function linesBeforeBranch(recordPath: string, lines: string[], sessionId: string | undefined): Promise<string[]> {
  const folder = dirname(recordPath);
  if (!sessionId || !SAFE_SESSION_ID.test(sessionId) || basename(folder) !== 'subagents') return lines;
  const originDir = dirname(folder);
  const originId = basename(originDir);
  if (originId === sessionId) return lines;
  const until = await lastSharedEntryAt(dirname(originDir), sessionId, originId);
  if (!until) return lines;
  const after = lines.findIndex((line) => {
    try {
      const at = (JSON.parse(line) as Entry).timestamp;
      return typeof at === 'string' && at > until;
    } catch {
      return false;
    }
  });
  return after === -1 ? lines : lines.slice(0, after);
}
