import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { i18n } from '@/i18n';
import { FollowUpBehavior, type ComposerShortcutSettings } from '@/shared';
import { followUpPlaceholder } from '../followUpPlaceholder';

/**
 * #771: while a turn runs, the placeholder says what each key does with the message. With the follow-up behavior set to
 * queue, the send key queues and the other key steers; the line used to say the opposite.
 */

const t = i18n.getFixedT('en', 'chat');
const settings = (behavior: FollowUpBehavior | null) =>
  ({ composerFollowUpBehavior: behavior }) as unknown as ComposerShortcutSettings;
// The key names depend on the machine's platform; what matters here is which action each one is given.
const words = (line: string) => line.replace(/\S*↵/g, 'KEY');

describe('followUpPlaceholder (#771)', () => {
  let language = 'en';
  beforeAll(async () => {
    language = i18n.language;
    await i18n.changeLanguage('en');
  });
  afterAll(async () => {
    await i18n.changeLanguage(language);
  });

  it.each([FollowUpBehavior.Steer, null])('with %s: the send key sends, the other queues', (behavior) => {
    const line = followUpPlaceholder(t, settings(behavior))!;

    expect(words(line.full)).toBe('KEY to send, KEY to queue for later');
    expect(words(line.otherKeyOnly)).toBe('KEY to queue for later');
  });

  it('with queue: the send key queues, the other steers', () => {
    const line = followUpPlaceholder(t, settings(FollowUpBehavior.Queue))!;

    expect(words(line.full)).toBe('KEY to queue for later, KEY to steer the current run');
    expect(words(line.otherKeyOnly)).toBe('KEY to steer the current run');
  });

  it('names two different keys', () => {
    const line = followUpPlaceholder(t, settings(FollowUpBehavior.Queue))!;
    const [send, other] = line.full.match(/\S*↵/g)!;

    expect(send).not.toBe(other);
    expect(line.otherKeyOnly.startsWith(other)).toBe(true);
  });
});
