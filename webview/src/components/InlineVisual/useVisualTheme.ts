import { useSyncExternalStore } from 'react';
import { readVisualTheme, type VisualTheme } from './visualTheme';

/**
 * One reading of the theme for every visual on screen. The chat changes theme by a class or a style on `<html>`
 * (the theme toggle, the IDE's colours arriving), so that is what is watched, and only while a visual is mounted.
 */
let current: VisualTheme | null = null;
let signature = '';
let observer: MutationObserver | null = null;
const listeners = new Set<() => void>();

function refresh(): void {
  const next = readVisualTheme();
  const nextSignature = JSON.stringify(next);
  if (nextSignature === signature) return;
  signature = nextSignature;
  current = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!observer) {
    observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    refresh();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
    }
  };
}

function snapshot(): VisualTheme {
  // Read afresh while nothing is watching: what was read for the last visual may be a theme ago.
  if (!observer || current === null) refresh();
  return current as VisualTheme;
}

export function useVisualTheme(): VisualTheme {
  return useSyncExternalStore(subscribe, snapshot);
}
