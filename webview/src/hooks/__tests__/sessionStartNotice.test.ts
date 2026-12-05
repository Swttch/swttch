import { describe, it, expect } from 'vitest';
import type { LoadedMessageDto } from '../../types';
import { placePromptSubmitNotice, placeSessionStartNotice } from '../sessionStartNotice';

const entry = (uuid: string, fields: Record<string, unknown>) => ({ uuid, ...fields }) as unknown as LoadedMessageDto;
const send = entry('q', { type: 'user', message: { role: 'user', content: 'question' } });
const reply = (content: unknown[], isStreaming = true) => entry('a', { type: 'assistant', isStreaming, message: { role: 'assistant', content } });
const notice = entry('n', { type: 'system', subtype: 'informational', content: 'UserPromptSubmit says: hi' });
const uuids = (list: LoadedMessageDto[]) => list.map((message) => message.uuid);

describe('where a hook notice goes on the live screen (#808)', () => {
  it('puts what a UserPromptSubmit hook said above a reply that has not started', () => {
    expect(uuids(placePromptSubmitNotice([send, reply([])], notice))).toEqual(['q', 'n', 'a']);
    expect(uuids(placePromptSubmitNotice([send, reply([{ type: 'text', text: 'x' }])], notice))).toEqual(['q', 'a', 'n']);
  });

  it('puts a SessionStart:clear notice at the end, not in front of an earlier send', () => {
    const cleared = { uuid: 'n', attachment: { hookName: 'SessionStart:clear' } };
    expect(uuids(placeSessionStartNotice([send], cleared))).toEqual(['q', 'n']);
  });
});
