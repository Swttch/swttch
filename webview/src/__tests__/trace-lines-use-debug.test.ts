/** Lines that only trace what the webview is doing go through console.debug (#723). */
import { describe, it, expect } from 'vitest';
import chatStreamContext from '../contexts/ChatStreamContext.tsx?raw';
import sessionContext from '../contexts/SessionContext.tsx?raw';
import agentChip from '../components/AgentTranscriptModal/AgentChip.tsx?raw';
import chatStream from '../hooks/useChatStream.ts?raw';

const TRACES: [string, string][] = [
  [chatStreamContext, 'Continuing generation via sendMessage'],
  [chatStreamContext, 'Retrying message:'],
  [sessionContext, 'Not connected, cannot load sessions'],
  [sessionContext, 'No root directory set, cannot load sessions'],
  [agentChip, '[workflow agent]'],
  [chatStream, 'Dev mode: simulating mock response'],
];

describe('webview trace lines', () => {
  it('all go through console.debug', () => {
    const wrong = TRACES.filter(([source, message]) => {
      const before = source.slice(0, source.indexOf(message));
      return [...before.matchAll(/console\.(\w+)\(/g)].pop()?.[1] !== 'debug';
    }).map(([, message]) => message);

    expect(wrong).toEqual([]);
  });
});
