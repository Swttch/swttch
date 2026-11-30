import { realpathSync, type Dirent } from 'fs';
import { readdir, stat } from 'fs/promises';
import { join } from 'path';
import { getProjectSessionsPath } from '../features/getProjectSessionsPath';

const SAFE_TASK_ID = /^[a-zA-Z0-9_-]+$/;

function isAbsolutePath(p: string): boolean {
  // Unix absolute path or Windows drive letter
  return p.startsWith('/') || /^[A-Za-z]:[/\\]/.test(p);
}

function sanitizeProjectKey(workingDir: string): string {
  return workingDir.replace(/[^a-zA-Z0-9_-]/g, '-');
}

export function getTmpBase(): string {
  const envVal = process.env.CLAUDE_CODE_TMPDIR;
  if (envVal && envVal.length > 0) return envVal;
  if (process.platform === 'win32') return process.env.TEMP ?? 'C:\\Temp';
  return '/tmp';
}

/**
 * Where a background task's output is, by its task id.
 *
 * A sub-agent's own record is kept for good beside its session (`<session>/subagents/agent-<id>.jsonl`, and a
 * backgrounded agent's task id IS its agent id), so when a session is named and the project holds that record, it is
 * the answer. The file the CLI puts in the runtime directory under the tmp root is only a way to that record, and
 * not a dependable one: on macOS and Linux it is a link which is gone once the tmp root is cleared, and on Windows it
 * is an empty file (#782).
 *
 * Any other task (a Bash command's log) has no record, and is looked for in the runtime directory.
 */
export async function findBackgroundTaskOutputPath(
  payload: { taskId: string; workingDir: string; sessionId?: string },
): Promise<{ path: string | null }> {
  const { taskId, workingDir, sessionId } = payload;
  if (sessionId) {
    const record = await findSubagentRecord({ taskId, workingDir, sessionId });
    if (record.path) return record;
  }
  return findInRuntimeDir(payload);
}

/**
 * A sub-agent's record kept beside the named session, or else beside another session of the project: a forked
 * conversation carries its calls but not their records, which stay with the session they ran in. Null when the agent
 * has no record in this project.
 */
async function findSubagentRecord(
  payload: { taskId: string; workingDir: string; sessionId: string },
): Promise<{ path: string | null }> {
  const { taskId, workingDir, sessionId } = payload;
  if (!taskId || !workingDir || !sessionId) return { path: null };
  if (!SAFE_TASK_ID.test(taskId) || !SAFE_TASK_ID.test(sessionId)) return { path: null };
  const sessionsDir = await getProjectSessionsPath(workingDir);
  const recordIn = async (session: string): Promise<string | null> => {
    const file = join(sessionsDir, session, 'subagents', `agent-${taskId}.jsonl`);
    try {
      return (await stat(file)).isFile() ? file : null;
    } catch {
      return null;
    }
  };

  const own = await recordIn(sessionId);
  if (own) return { path: own };

  let entries: Dirent[];
  try {
    entries = await readdir(sessionsDir, { withFileTypes: true });
  } catch {
    return { path: null };
  }
  // Agent ids are random, so at most one other session holds this one.
  const others = await Promise.all(entries.filter((entry) => entry.isDirectory()).map((entry) => recordIn(entry.name)));
  return { path: others.find((file) => file !== null) ?? null };
}

async function findInRuntimeDir(
  payload: { taskId: string; workingDir: string },
): Promise<{ path: string | null }> {
  const { taskId, workingDir } = payload;

  if (!taskId || !workingDir) return { path: null };
  if (!SAFE_TASK_ID.test(taskId)) return { path: null };
  if (!isAbsolutePath(workingDir)) return { path: null };

  // Windows: no uid-based directory support
  if (process.platform === 'win32') return { path: null };

  const uid: number | null = process.getuid?.() ?? null;
  if (uid === null) return { path: null };

  const base = getTmpBase();
  let tmpRoot: string;
  try { tmpRoot = realpathSync(base); } catch { tmpRoot = base; }

  const projectKey = sanitizeProjectKey(workingDir);

  const baseDir = join(tmpRoot, `claude-${uid}`, projectKey);

  let runtimeDirs: string[];
  try {
    runtimeDirs = await readdir(baseDir);
  } catch {
    return { path: null };
  }

  const candidates: { path: string; mtime: number }[] = [];
  for (const dir of runtimeDirs) {
    const candidate = join(baseDir, dir, 'tasks', `${taskId}.output`);
    try {
      const s = await stat(candidate);
      if (s.isFile()) candidates.push({ path: candidate, mtime: s.mtimeMs });
    } catch {
      // not present, skip
    }
  }

  if (candidates.length === 0) return { path: null };
  candidates.sort((a, b) => b.mtime - a.mtime);
  return { path: candidates[0].path };
}
