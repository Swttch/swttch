import { useState } from 'react';
import Tippy from '@tippyjs/react/headless';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { useEscapeLayer } from '@/hooks/useEscapeLayer';
import { FollowUpChoices } from './FollowUpChoices';
import { useFollowUpChoice } from './useFollowUpChoice';

/**
 * The classic composer's chevron beside the send button: a shortcut to the "follow-up behavior"
 * setting, so switching between queueing and steering does not mean a trip to
 * Settings. The next-gen composer keeps the same choice in its + menu.
 */
export function FollowUpMenu() {
  const choice = useFollowUpChoice();
  const [open, setOpen] = useState(false);

  // Focus stays on the trigger, so a handler on the menu would never see Escape; and the composer reads
  // an unhandled Escape as "stop the stream".
  useEscapeLayer(() => { setOpen(false); return true; }, open);

  return (
    <Tippy
      visible={open}
      onClickOutside={() => setOpen(false)}
      interactive
      placement="top-end"
      offset={[0, 6]}
      render={attrs => (
        <div {...attrs} role="menu" aria-label={choice.label}
          className="z-50 min-w-[190px] p-1 bg-surface-overlay border border-border-default rounded-xl shadow-lg">
          <FollowUpChoices choice={choice} onChosen={(value) => { setOpen(false); choice.choose(value); }} />
        </div>
      )}
    >
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-label={choice.label}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center justify-center w-[16px] h-[26px] rounded-md text-text-tertiary hover:text-text-primary hover:bg-surface-hover transition-colors"
      >
        <ChevronDownIcon className="w-3.5 h-3.5" />
      </button>
    </Tippy>
  );
}
