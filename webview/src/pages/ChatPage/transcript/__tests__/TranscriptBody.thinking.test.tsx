import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createRef } from 'react';
import type { LoadedMessageDto } from '../../../../types';
import { TranscriptBody } from '../TranscriptBody';

vi.mock('../../StreamingMessage', () => ({ StreamingMessage: ({ content }: { content: string }) => <p>{content}</p> }));
vi.mock('../TranscriptFileChanges', () => ({ TranscriptFileChanges: () => null, changedFilesOf: () => [] }));

let view: 'normal' | 'thinking' | 'verbose' = 'normal';
vi.mock('../../message-renderers/transcriptViewMode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../message-renderers/transcriptViewMode')>()),
  useTranscriptViewMode: () => view,
}));

let claudeSettings: Record<string, unknown> = {};
vi.mock('@/contexts/ClaudeSettingsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/ClaudeSettingsContext')>()),
  useClaudeSettingsOrNull: () => ({ settings: claudeSettings }),
}));

const NARRATION = 'CAQS5gYKEQgkGAI4AUIJbmFycmF0aW9u';

const reply = {
  uuid: 'a',
  type: 'assistant',
  message: {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'The user wants a short answer.' },
      { type: 'thinking', thinking: 'The tests pass, now the docs.', signature: NARRATION },
      { type: 'text', text: 'All done.' },
    ],
  },
} as unknown as LoadedMessageDto;

const draw = () => render(<TranscriptBody body={[reply]} mergedMessagesRef={createRef() as never} />);

// #834: a model behind a gateway sends its thinking even when it was asked not to.
describe('TranscriptBody, what Claude thought', () => {
  beforeEach(() => {
    view = 'normal';
    claudeSettings = {};
  });

  it('is left out of Normal, and narration is not', () => {
    draw();
    expect(screen.getByText('The tests pass, now the docs.')).toBeInTheDocument();
    expect(screen.getByText('All done.')).toBeInTheDocument();
    expect(screen.queryByText('The user wants a short answer.')).not.toBeInTheDocument();
  });

  it.each(['thinking', 'verbose'] as const)('is drawn in %s', (mode) => {
    view = mode;
    draw();
    expect(screen.getByText('The user wants a short answer.')).toBeInTheDocument();
  });

  it('is drawn in Normal for a user who turned thinking summaries on', () => {
    claudeSettings = { showThinkingSummaries: true };
    draw();
    expect(screen.getByText('The user wants a short answer.')).toBeInTheDocument();
  });
});
