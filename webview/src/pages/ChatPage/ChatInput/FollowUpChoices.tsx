import { CheckIcon } from '@heroicons/react/24/outline';
import type { FollowUpBehavior } from '@/shared';
import type { useFollowUpChoice } from './useFollowUpChoice';

interface Props {
  choice: ReturnType<typeof useFollowUpChoice>;
  onChosen: (value: FollowUpBehavior) => void;
}

/** The rows of the two follow-up behaviors, the one in effect ticked. */
export function FollowUpChoices({ choice, onChosen }: Props) {
  return (
    <>
      {choice.items.map(item => (
        <button
          key={item.value}
          type="button"
          role="menuitemradio"
          aria-checked={item.value === choice.current}
          onClick={() => onChosen(item.value)}
          className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-start text-sm font-normal text-text-primary hover:bg-surface-pressed whitespace-nowrap"
        >
          <CheckIcon className={`w-[15px] h-[15px] shrink-0 ${item.value === choice.current ? '' : 'invisible'}`} />
          {item.label}
        </button>
      ))}
    </>
  );
}
