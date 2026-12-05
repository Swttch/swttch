/**
 * Every other line this change moved to debug level, so none can drift back (#723).
 * Each fragment is the text that follows the logging call it belongs to.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const LINES: Record<string, string[]> = {
  'bridge/jetbrains-bridge.ts': [
    '\'[node-backend]\', `[DEBUG:bridge.request] method=${method}, rpcClients.size=${this.rpcClients.size}, client=${client ? `readyState=${client.readyState}` : \'null\'}`);',
    '\'[node-backend]\', `[DEBUG:bridge.request] sending: ${redactRpcLog(request)}`);',
  ],
  'core/claude-process.ts': [
    '\'[node-backend]\', `Sending to stdin: ${stdinMessage.length} bytes`);',
    '\'[node-backend]\', `Sending interrupt to stdin: ${stdinMessage.trimEnd()}`);',
    '\'[node-backend]\', `Sending tool_result to stdin: ${logPreview}`);',
    '\'[node-backend]\', `Sending set_model "${model}" to stdin`);',
    '`No live CLI for session ${sessionId}; "${inputMode}" applies at next spawn`,',
    '\'[node-backend]\', `Sending set_permission_mode "${cliFlag}" to stdin`);',
    '`Sending control_request "${String(request.subtype)}" to stdin (request_id: ${requestId})`,',
    '\'[node-backend]\', `Sending control_response to stdin: ${logPreview}`);',
  ],
  'core/features/claude-settings.ts': [
    '\'[node-backend]\', `Claude settings: ${JSON.stringify(settings)}`);',
  ],
  'core/features/getSessionsList.ts': [
    '\'[getSessionsList]\', `looking in: ${sessionsPath}`);',
    '\'[node-backend]\', `Found .jsonl files: ${jsonlFiles.length}`);',
    '\'[node-backend]\', `Sessions dir not found: ${sessionsPath}`);',
    '\'[node-backend]\', `getSessionsList workingDir: ${workingDir}`);',
    '\'[node-backend]\', `Returning sessions count: ${page.sessions.length} of ${page.total}`);',
  ],
  'core/features/loadCliConfig.ts': [
    '\'[loadCliConfig]\', `returning cached config for ${workingDir}`);',
    '\'[loadCliConfig]\', `dedup — waiting for pending request for ${workingDir}`);',
    '\'[loadCliConfig]\', \'resolved from stdout\');',
    '\'[loadCliConfig]\', `process closed with code: ${code} stdout length: ${stdoutBytes}`);',
    '\'[loadCliConfig]\', `close fallback: ${config ? \'found\' : \'null\'}`);',
  ],
  'core/features/loadSessionMessages.ts': [
    '\'[node-backend]\', `No transcript yet for session ${targetSessionId}`);',
  ],
  'core/features/resolveDiff.ts': [
    '`Diff resolved for ${params.toolUseId}: no stored preview, letting the original call through`,',
    'edited !== undefined',
    '\'[node-backend]\', `Edit notice for ${sessionId}: nothing to report`);',
    '\'[node-backend]\', `Edit notice for ${sessionId}: held until the turn ends`);',
  ],
  'core/features/reviewBaseWatch.ts': [
    '`Review base changed for ${toolUseId} (${preview.filePath}); told the review surface`,',
  ],
  'core/handlers/createSession.ts': [
    '\'[node-backend]\', \'Client unsubscribed, will create new session on next message\');',
  ],
  'core/handlers/getCliConfig.ts': [
    '\'[node-backend]\', `Loading CLI config for cwd: ${cwd}${refresh ? \' (refresh)\' : \'\'}`);',
    '\'[node-backend]\', \'CLI config loaded\');',
  ],
  'core/handlers/getCliUpdateInfo.ts': [
    '\'[node-backend]\', `claude update info: ${JSON.stringify({ ...info, paths })}`);',
  ],
  'core/handlers/getSessions.ts': [
    '\'[getSessions]\', `resolved workingDir: ${workingDir}`);',
    '`requested offset: ${offset} limit: ${limit} -> returning sessions: ${page.sessions.length} of ${page.total} ` +',
  ],
  'core/handlers/getVersion.ts': [
    '\'[node-backend]\', `which claude: ${path ?? \'(not found)\'}`));',
    '\'[node-backend]\', `claude --version: ${raw}`);',
  ],
  'core/handlers/login.ts': [
    '\'[login]\', `OAuth URL available, forwarding to webview: ${url}`);',
  ],
  'core/handlers/sessionActivity.ts': [
    '\'[node-backend]\', `${connectionId} reported its screen ${visible ? \'showing\' : \'hidden\'}`);',
  ],
  'core/handlers/sessionStarted.ts': [
    '\'[node-backend]\', `Transcript appeared for session ${sessionId}: handing over its row`);',
  ],
  'core/handlers/setModel.ts': [
    '\'[node-backend]\', `Setting model to "${model}" for session ${sessionId}`);',
  ],
  'core/handlers/showNotification.ts': [
    '`notification outcome: code=${outcome.code} stdout=${JSON.stringify(outcome.stdout)} ` +',
  ],
  'core/handlers/stopGeneration.ts': [
    '\'[node-backend]\', `Interrupting generation for session ${sessionId} via stdin control_request`);',
  ],
  'core/handlers/toolResponse.ts': [
    '\'[node-backend]\', `CONTROL_RESPONSE sent for request ${controlRequestId} (approved: ${approved})`);',
    '\'[node-backend]\', `TOOL_RESPONSE sent ${outcome}`);',
  ],
  'server.ts': [
    '`Received: RESOLVE_DIFF from the IDE (session=${parsed.sessionId}, edited=${parsed.editedContent !== undefined})`,',
  ],
  'ws/connection-manager.ts': [
    '`Cancelled cleanup timer for session ${sessionId} (subscriber reconnected)`,',
    '`${connectionId} subscribed to session ${sessionId} (subscribers: ${session.subscribers.size})`,',
    '`${connectionId} unsubscribed from session ${sessionId} (subscribers: ${session.subscribers.size})`,',
  ],
};

const DEBUG = ['console.debug', 'logDebug'];

/** True when every occurrence of the fragment follows a debug call. */
function isDebug(source: string, fragment: string): boolean {
  let at = source.indexOf(fragment);
  if (at < 0) return false;
  for (; at >= 0; at = source.indexOf(fragment, at + 1)) {
    const opened = [...source.slice(0, at).matchAll(/(console\.\w+|logDebug)\(/g)].pop();
    if (!opened || !DEBUG.includes(opened[1])) return false;
  }
  return true;
}

describe('lines moved to debug level', () => {
  it('stay there', () => {
    const wrong = Object.entries(LINES).flatMap(([file, fragments]) => {
      const source = readFileSync(join(__dirname, '..', file), 'utf8');
      return fragments.filter((fragment) => !isDebug(source, fragment)).map((fragment) => `${file}: ${fragment}`);
    });

    expect(wrong).toEqual([]);
  });
});
