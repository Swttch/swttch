import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type SyntheticEvent } from 'react';
import { isMobile } from '@/config/environment';

/** How long after a press on the composer a lost focus is still that press's doing. */
const PRESS_TAIL_MS = 500;

const NEVER = { held: false, releasedAt: Number.NEGATIVE_INFINITY };

const isEditor = (target: EventTarget) =>
  (target as Element).closest('input, textarea, [contenteditable]:not([contenteditable="false"])') !== null;

/**
 * Whether the composer is being used on a phone: from the moment its editor is tapped until the person leaves it. A
 * narrow composer stands in two rows for that time. The tap begins it, not the focus: the app gives the editor the focus
 * on its own too, and a phone brings no keyboard up for that. On a computer it is never in use: no keyboard comes up
 * over the chat, and what is typed alone decides the rows.
 *
 * The focus going is not by itself leaving. iOS Safari takes it from the editor on a tap on a button and gives it to
 * nothing, and the rows folding then would move the button from under the finger, or the menu it has just opened. So a
 * focus lost to a press on the composer (its menus included) keeps it in use, until a press lands elsewhere. A focus
 * lost with no press, as when the keyboard is put away, leaves it.
 *
 * Put `handlers` on the composer's root. React hands them the events of its menus too, wherever those are drawn.
 */
export function useComposerInUse() {
  const [inUse, setInUse] = useState(false);
  const focused = useRef(false);
  /** The last press that began on the composer, to tell it from one elsewhere when it reaches the document. */
  const ownPress = useRef<Event | null>(null);
  const press = useRef(NEVER);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const onDown = (e: Event) => {
      if (e === ownPress.current) return;
      press.current = NEVER;
      if (!focused.current) setInUse(false);
    };
    const onUp = () => {
      if (press.current.held) press.current = { held: false, releasedAt: Date.now() };
    };
    // The composer's own handler runs on the way down, so it has marked its press before this hears of it.
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onUp, true);
      clearTimeout(leaving.current);
    };
  }, []);

  const handlers = {
    onPointerDownCapture: (e: ReactPointerEvent) => {
      ownPress.current = e.nativeEvent;
      press.current = { held: true, releasedAt: Number.NEGATIVE_INFINITY };
    },
    onClick: (e: SyntheticEvent) => {
      // Only the editor begins a use: a button that was pressed must not move under the finger.
      if (isMobile() && isEditor(e.target)) setInUse(true);
    },
    onFocus: () => {
      focused.current = true;
    },
    onBlur: () => {
      focused.current = false;
      clearTimeout(leaving.current);
      // Asked a moment later: the focus may only be moving to another part of the composer.
      leaving.current = setTimeout(() => {
        const { held, releasedAt } = press.current;
        if (focused.current || held || Date.now() - releasedAt < PRESS_TAIL_MS) return;
        setInUse(false);
      }, 0);
    },
  };

  return { inUse, handlers };
}
