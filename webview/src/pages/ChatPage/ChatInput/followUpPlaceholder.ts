import type { TFunction } from 'i18next';
import { FollowUpBehavior, resolveFollowUpBehavior, type ComposerShortcutSettings } from '@/shared';
import { invertKeyLabel, sendKeyLabel } from '@/utils/composerShortcut';

/** The desktop app draws the Enter key as the return symbol ("↵", "⌘↵") rather than spelling it out. */
export const returnSymbol = (label: string) => label.replace(/Enter/g, '↵');

/**
 * What the composer's placeholder says while a turn runs: what each of the two keys does with the message, as the
 * follow-up behavior has it. The send key follows the setting and the other key does the opposite.
 *
 * `otherKeyOnly` is the line without the send key's own part, for where the whole one does not fit. Null when no key is
 * bound to the opposite, so there is only one thing to say.
 */
export function followUpPlaceholder(t: TFunction<'chat'>, settings: ComposerShortcutSettings) {
  const otherKey = invertKeyLabel(settings);
  if (otherKey === '') return null;
  const queues = resolveFollowUpBehavior(settings) === FollowUpBehavior.Queue;
  const key = returnSymbol(otherKey);

  return {
    full: t(queues ? 'chatInput.placeholder.followUpWhenQueue' : 'chatInput.placeholder.followUp', {
      send: returnSymbol(sendKeyLabel(settings)),
      queue: key,
    }),
    otherKeyOnly: t(queues ? 'chatInput.placeholder.steerKeyOnly' : 'chatInput.placeholder.queueKeyOnly', { key }),
  };
}
