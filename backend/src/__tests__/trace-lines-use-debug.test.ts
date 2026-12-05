/**
 * Lines that only trace a request, a file watch or a piece of bookkeeping go through
 * `logDebug`. Found by reading every log call of the backend (#723).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const TRACES: Record<string, string[]> = {
  'core/features/claude-settings.ts': [
    'Claude settings file watcher already started',
    'Claude settings file changed, broadcasting',
    'Watching ${claudeSettingsFile()}',
    'Claude settings file watcher stopped',
  ],
  'core/features/settings-watcher.ts': [
    'All settings file watchers stopped',
    'Directory does not exist, skipping watch',
    'Watching ${join(dirPath, targetFile)}',
    'Stopped watching ${key}',
  ],
  'core/features/getSessionsList.ts': ['Sessions dir not found'],
  'core/features/resolveDiff.ts': [
    'no stored preview, letting the original call through',
    "applied the reviewer's edited text",
    'nothing to report',
    'held until the turn ends',
  ],
  'core/features/reviewBaseWatch.ts': ['told the review surface'],
  'core/handlers/refreshDiffPreview.ts': ['Refreshed review ${toolUseId}'],
  'core/handlers/getVersion.ts': ['which claude', 'claude --version'],
  'core/handlers/getCliUpdateInfo.ts': ['claude update info'],
  'core/handlers/showNotification.ts': ['notification outcome'],
  'core/handlers/login.ts': ['OAuth URL available'],
  'core/handlers/setModel.ts': ['Setting model to'],
  'core/handlers/stopSession.ts': ['Interrupting session'],
  'core/handlers/stopGeneration.ts': ['Interrupting generation'],
  'core/handlers/sessionStarted.ts': ['handing over its row'],
  'core/handlers/createSession.ts': ['Client unsubscribed'],
  'core/claude-process.ts': ['applies at next spawn', 'CLI reports permission mode'],
  'ws/connection-manager.ts': [
    'Cancelled cleanup timer',
    'subscribed to session ${sessionId} (subscribers',
    'unsubscribed from session',
    'scheduling cleanup in',
    'keeping it for now',
    'Idle shutdown timer cancelled',
  ],
  'server.ts': ['Received: RESOLVE_DIFF', 'IDE refresh for ${toolUseId}: ${outcome.status}', 'Broadcasting ${event}'],
};

/** The name of the logging call that a message belongs to: the last one opened before it. */
function callerOf(source: string, fragment: string): string {
  const at = source.indexOf(fragment);
  if (at < 0) return 'message not found';
  const opened = [...source.slice(0, at).matchAll(/(console\.\w+|logDebug)\(/g)].pop();
  return opened ? opened[1] : 'no call';
}

describe('backend trace lines', () => {
  it('all go through logDebug', () => {
    const wrong = Object.entries(TRACES).flatMap(([file, fragments]) => {
      const source = readFileSync(join(__dirname, '..', file), 'utf8');
      return fragments
        .map((fragment) => ({ file, fragment, caller: callerOf(source, fragment) }))
        .filter(({ caller }) => caller !== 'logDebug')
        .map(({ caller }, i) => `${file} #${i} ${caller}`);
    });

    expect(wrong).toEqual([]);
  });
});
