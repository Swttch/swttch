import { useSyncExternalStore } from 'react';
import { SCREENS } from '@/config/screens';

/** The same question Tailwind's `max-xs:` asks, so a script and the classes always agree. */
export const BELOW_XS_QUERY = `not all and (min-width: ${SCREENS.xs})`;

function subscribe(onChange: () => void) {
  const query = window.matchMedia(BELOW_XS_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** Whether the window is narrower than the `xs` breakpoint: a phone, or a window made that narrow. */
export function useBelowXs(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(BELOW_XS_QUERY).matches);
}
