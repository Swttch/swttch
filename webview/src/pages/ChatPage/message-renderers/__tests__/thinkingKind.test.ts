import { describe, it, expect } from 'vitest';
import { isNarration } from '../thinkingKind';
import { ContentBlockType, type ThinkingBlockDto } from '../../../../dto/message/ContentBlockDto';

const signed = (signature?: string) => ({ type: ContentBlockType.Thinking, thinking: 'x', signature }) as ThinkingBlockDto;

// The start of signatures CLI 2.1.345 wrote, up to where the kind is.
const THINKING = 'CAQS+gUKEAgkGAI4AUIIdGhpbmtpbmcS';
const NARRATION = 'CAQS5gYKEQgkGAI4AUIJbmFycmF0aW9u';

describe('isNarration', () => {
  it('reads the kind out of the signature', () => {
    expect(isNarration(signed(NARRATION))).toBe(true);
    expect(isNarration(signed(THINKING))).toBe(false);
  });

  it.each([undefined, '', 'not base64 !', 'bmFycmF0aW9u', btoa('narration'), '////////////////'])(
    'takes a block whose signature says nothing for thinking (%s)',
    (signature) => {
      expect(isNarration(signed(signature))).toBe(false);
    },
  );
});
