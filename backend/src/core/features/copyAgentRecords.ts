import { mkdir, readdir, readFile, writeFile } from 'fs/promises';
import { join } from 'path';

/** A sub-agent's record, as the CLI names it in `<session>/subagents/`. */
const RECORD = /^(agent-[a-zA-Z0-9_-]+)\.jsonl$/;

function timeOf(line: string): string | null {
  try {
    const { timestamp } = JSON.parse(line) as { timestamp?: unknown };
    return typeof timestamp === 'string' ? timestamp : null;
  } catch {
    return null;
  }
}

/** The time a conversation ends at: that of the last of its lines that says one. */
export function lastEntryAt(lines: readonly string[]): string | null {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const at = timeOf(lines[index]);
    if (at) return at;
  }
  return null;
}

/**
 * Give a branched conversation its own copy of what its sub-agents had written when it was made, as the desktop app
 * does (#782). A branch carries the calls to those agents, and without the records they open empty.
 *
 * Each record is copied up to the first line written after `until`, where the branch ends: an agent woken again in the
 * conversation it came from, or one that started there later, is nothing the branch ever saw. The `.meta.json` beside a
 * record names the call that started it and goes with it. Lines are copied as they are.
 *
 * A record that cannot be copied is logged and left out; the branch stands without it.
 */
export async function copyAgentRecords(fromSessionDir: string, toSessionDir: string, until: string): Promise<void> {
  const from = join(fromSessionDir, 'subagents');
  const to = join(toSessionDir, 'subagents');
  let names: string[];
  try {
    names = await readdir(from);
  } catch {
    return; // No sub-agent ever ran in this conversation.
  }

  // One at a time: records run to hundreds of kilobytes each and a long conversation has many.
  for (const name of names) {
    const agent = RECORD.exec(name)?.[1];
    if (!agent) continue;
    try {
      const lines = (await readFile(join(from, name), 'utf8')).split('\n').filter((line) => line.trim() !== '');
      const after = lines.findIndex((line) => (timeOf(line) ?? '') > until);
      const kept = after === -1 ? lines : lines.slice(0, after);
      if (kept.length === 0) continue;
      await mkdir(to, { recursive: true, mode: 0o700 });
      await writeFile(join(to, name), `${kept.join('\n')}\n`, { mode: 0o600 });
      const meta = await readFile(join(from, `${agent}.meta.json`)).catch(() => null);
      if (meta) await writeFile(join(to, `${agent}.meta.json`), meta, { mode: 0o600 });
    } catch (err) {
      console.error('[node-backend]', `Could not copy the record ${name} into the branched session:`, err);
    }
  }
}
