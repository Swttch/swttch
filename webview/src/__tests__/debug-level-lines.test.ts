/**
 * Every other line this change moved to debug level, so none can drift back (#723).
 * Each fragment is the text that follows the logging call it belongs to.
 */
import { describe, it, expect } from 'vitest';
import source0 from '../adapters/BrowserAdapter.ts?raw';
import source1 from '../adapters/JetBrainsAdapter.ts?raw';
import source2 from '../components/AgentTranscriptModal/AgentChip.tsx?raw';
import source3 from '../components/AgentTranscriptModal/SubagentRunView.tsx?raw';
import source4 from '../contexts/AppProviders.tsx?raw';
import source5 from '../contexts/ChatStreamContext.tsx?raw';
import source6 from '../contexts/SessionContext.tsx?raw';
import source7 from '../hooks/useChatStream.ts?raw';
import source8 from '../pages/ChatPage/ChatMessageArea.tsx?raw';
import source9 from '../pages/ChatPage/message-renderers/ToolRenderer.tsx?raw';
import source10 from '../pages/ChatPage/message-renderers/ToolRenderers/TodoWriteRenderer.tsx?raw';
import source11 from '../pages/ChatPage/transcript/TranscriptArea.tsx?raw';
import source12 from '../pages/ChatPage/transcript/TranscriptBody.tsx?raw';

const SOURCES: Record<string, string> = {
  'adapters/BrowserAdapter.ts': source0,
  'adapters/JetBrainsAdapter.ts': source1,
  'components/AgentTranscriptModal/AgentChip.tsx': source2,
  'components/AgentTranscriptModal/SubagentRunView.tsx': source3,
  'contexts/AppProviders.tsx': source4,
  'contexts/ChatStreamContext.tsx': source5,
  'contexts/SessionContext.tsx': source6,
  'hooks/useChatStream.ts': source7,
  'pages/ChatPage/ChatMessageArea.tsx': source8,
  'pages/ChatPage/message-renderers/ToolRenderer.tsx': source9,
  'pages/ChatPage/message-renderers/ToolRenderers/TodoWriteRenderer.tsx': source10,
  'pages/ChatPage/transcript/TranscriptArea.tsx': source11,
  'pages/ChatPage/transcript/TranscriptBody.tsx': source12,
};

const LINES: Record<string, string[]> = {
  'adapters/BrowserAdapter.ts': [
    '\'[BrowserAdapter] Opened new browser tab:\', url.pathname);',
    '\'[BrowserAdapter] Focused the browser tab already showing:\', key);',
    '\'[BrowserAdapter] Opened browser tab:\', key);',
    '\'[BrowserAdapter] Sent OPEN_FILE request:\', filePath, line ?? \'\');',
    '\'[BrowserAdapter] Sent OPEN_TERMINAL request:\', workingDir);',
    '\'[BrowserAdapter] Opened URL in new tab:\', url);',
    '\'[BrowserAdapter] Sent RESTART_BACKEND via WebSocket bridge\');',
  ],
  'adapters/JetBrainsAdapter.ts': [
    '\'[JetBrainsAdapter] Sent NEW_TAB via WebSocket bridge:\', path ?? \'(new conversation)\');',
    '\'[JetBrainsAdapter] Sent OPEN_TAB via WebSocket bridge:\', path);',
    '\'[JetBrainsAdapter] Sent OPEN_FILE via WebSocket bridge:\', filePath, line ?? \'\');',
    '\'[JetBrainsAdapter] Sent OPEN_TERMINAL via WebSocket bridge:\', workingDir);',
    '\'[JetBrainsAdapter] Sent OPEN_DEV_TOOLS via WebSocket bridge\');',
    '\'[JetBrainsAdapter] Sent OPEN_URL via WebSocket bridge:\', url);',
    '\'[JetBrainsAdapter] Sent RESTART_BACKEND via WebSocket bridge\');',
  ],
  'components/AgentTranscriptModal/AgentChip.tsx': [
    '\'[workflow agent]\', agent);',
  ],
  'components/AgentTranscriptModal/SubagentRunView.tsx': [
    'task)}',
  ],
  'contexts/AppProviders.tsx': [
    '\'[SessionLoader] Bridge connected, loading sessions...\');',
    '\'[SessionLoader] Session reaction:\', {',
    '\'[SessionLoader] Ignoring stale SESSION_LOADED for:\', sid, \'(current:\', currentSessionIdRef.current, \')\');',
    '\'[SessionLoader] Skipping empty SESSION_LOADED for newly created session:\', sid);',
    '\'[SessionLoader] Session loaded:\', rawMessages.length, \'messages, prepend:\', !!prepend, \'append:\', !!append, \'around:\', !!around, \'reset:\', !!reset, \'hasMore:\', !!hasMore);',
  ],
  'contexts/ChatStreamContext.tsx': [
    '\'[ChatStreamContext] Stream started:\', messageId);',
    '\'[ChatStreamContext] Stream ended:\', messageId);',
    '\'[ChatStreamContext] TOOL_USE received:\', message.payload);',
    '\'[ChatStreamContext] DIFF_PROPOSED received:\', message.payload);',
    '\'[ChatStreamContext] Sending interrupt to backend\');',
  ],
  'contexts/SessionContext.tsx': [
    '\'[SessionContext] Settings not loaded yet, deferring session load\');',
    '\'[SessionContext] Loading sessions from:\', rootDir, \'nested:\', includeNested);',
    '\'[SessionContext] Loaded CLI sessions:\', result.sessions.length, \'hasMore:\', result.hasMore);',
    '\'[SessionContext] switchSession called with:\', sessionId);',
  ],
  'hooks/useChatStream.ts': [
    '\'[useChatStream] Loaded messages:\', convertedMessages.length);',
  ],
  'pages/ChatPage/ChatMessageArea.tsx': [
    'section.head, mergedMessages.indexOf(section.head!), mergedMessages); // NEVER REMOVE THIS LINE',
    'message, mergedMessages.indexOf(message), mergedMessages); // NEVER REMOVE THIS LINE',
  ],
  'pages/ChatPage/message-renderers/ToolRenderer.tsx': [
    'toolUse)}>',
  ],
  'pages/ChatPage/message-renderers/ToolRenderers/TodoWriteRenderer.tsx': [
    'props.toolUse, todos)}>',
  ],
  'pages/ChatPage/transcript/TranscriptArea.tsx': [
    'section.head, mergedMessages.indexOf(section.head!), mergedMessages); // NEVER REMOVE THIS LINE',
  ],
  'pages/ChatPage/transcript/TranscriptBody.tsx': [
    'entry, mergedMessages.indexOf(entry), mergedMessages); // NEVER REMOVE THIS LINE',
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
      const source = SOURCES[file];
      return fragments.filter((fragment) => !isDebug(source, fragment)).map((fragment) => `${file}: ${fragment}`);
    });

    expect(wrong).toEqual([]);
  });
});
