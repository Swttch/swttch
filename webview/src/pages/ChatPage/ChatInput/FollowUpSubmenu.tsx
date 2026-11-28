import { useRef, useState } from 'react';
import Tippy from '@tippyjs/react/headless';
import { ChevronRightIcon } from '@heroicons/react/16/solid';
import { FollowUpChoices } from './FollowUpChoices';
import { useFollowUpChoice } from './useFollowUpChoice';

/** The room between the + menu's item and the choices beside it. */
const GAP = 8;

/** The box of the choices' own menu, which the measured copy shares. */
const CHOICES_BOX = 'min-w-[190px] p-1 border rounded-xl';

function QueueIcon() {
  return (
    <svg className="w-[15px] h-[15px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 12H3M16 6H3M10 18H3M21 6v10a2 2 0 0 1-2 2h-5" />
      <path d="m16 16-2 2 2 2" />
    </svg>
  );
}

/**
 * The + menu's follow-up item: what Claude does with a message sent while it works. Hovering it (or pressing it, where
 * there is no hover) opens the two choices in a menu beside it. Where the window has no room beside it, as on a phone,
 * a press unfolds the choices under the item instead, inside the + menu, so that nothing lies over it.
 */
export function FollowUpSubmenu({ onChosen }: { onChosen: () => void }) {
  const choice = useFollowUpChoice();
  const [beside, setBeside] = useState(false);
  const [under, setUnder] = useState(false);
  const itemRef = useRef<HTMLButtonElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);

  // Asked at the moment of opening, when the menu stands where it will stand. All of it is read from rectangles, so
  // the numbers agree whatever the UI zoom does to them.
  const fitsBeside = () => {
    const item = itemRef.current;
    const measure = measureRef.current;
    if (!item || !measure) return false;
    const end = item.getBoundingClientRect().right + GAP + measure.getBoundingClientRect().width;
    return end <= document.documentElement.getBoundingClientRect().right;
  };

  const choose = (value: Parameters<typeof choice.choose>[0]) => {
    onChosen();
    choice.choose(value);
  };
  const open = beside || under;

  return (
    // The choices are put inside this element, so inside the + menu: the menu stays open while the pointer is on them.
    <div>
      <Tippy
        placement="right-start"
        interactive
        trigger="mouseenter focus click"
        hideOnClick={false}
        delay={[80, 120]}
        offset={[0, GAP]}
        onShow={() => {
          if (!fitsBeside()) return false;
          setBeside(true);
          return undefined;
        }}
        onHide={() => setBeside(false)}
        render={(attrs) => (
          <div {...attrs} role="menu" aria-label={choice.label}
            className={`z-50 bg-surface-overlay border-border-default shadow-lg ${CHOICES_BOX}`}>
            <FollowUpChoices choice={choice} onChosen={choose} />
          </div>
        )}
      >
        <button
          ref={itemRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => { if (!fitsBeside()) setUnder((v) => !v); }}
          className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-start text-sm font-normal text-text-primary whitespace-nowrap hover:bg-surface-pressed ${beside ? 'bg-surface-pressed' : ''}`}
        >
          <span className="text-text-secondary flex"><QueueIcon /></span>
          <span className="flex-1">{choice.label}</span>
          <ChevronRightIcon aria-hidden="true" className={`w-3.5 h-3.5 shrink-0 text-text-secondary ${under ? 'rotate-90' : ''}`} />
        </button>
      </Tippy>
      {under && (
        // Indented by an item's icon and its gap, so the choices read as the item's own.
        <div role="group" aria-label={choice.label} className="ps-[25px]">
          <FollowUpChoices choice={choice} onChosen={choose} />
        </div>
      )}
      {/* The choices' menu, laid out only to be measured: cut off to nothing so that it takes no place. */}
      <span className="absolute w-0 h-0 overflow-hidden invisible pointer-events-none" aria-hidden="true">
        <span ref={measureRef} data-follow-up-measure className={`inline-block ${CHOICES_BOX}`}>
          {choice.items.map((item) => (
            <span key={item.value} className="flex items-center gap-2.5 px-2.5 text-sm whitespace-nowrap">
              <span className="w-[15px] shrink-0" />
              {item.label}
            </span>
          ))}
        </span>
      </span>
    </div>
  );
}
