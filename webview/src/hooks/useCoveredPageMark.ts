import { useEffect } from 'react';
import { useCoveredByHost } from './useCoveredByHost';

/** On the document while the host covers the page; index.css pauses every CSS animation under it. */
const COVERED_ATTRIBUTE = 'data-ccg-covered';

export function useCoveredPageMark(): void {
  const covered = useCoveredByHost();

  useEffect(() => {
    if (!covered) return;
    document.documentElement.setAttribute(COVERED_ATTRIBUTE, '');
    return () => document.documentElement.removeAttribute(COVERED_ATTRIBUTE);
  }, [covered]);
}
