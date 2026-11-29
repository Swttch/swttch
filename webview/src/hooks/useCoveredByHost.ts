import { useSyncExternalStore } from 'react';
import { isCoveredByHost, subscribeShowing } from '@/utils/pageShowing';

/** `isCoveredByHost` as React state, for what animates. */
export function useCoveredByHost(): boolean {
  return useSyncExternalStore(subscribeShowing, isCoveredByHost, () => false);
}
