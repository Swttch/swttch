import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { TopBarProvider, useTopBar, TOP_BAR_HEIGHT, NARROW_TOP_BAR_HEIGHT } from '../TopBarContext';
import { BELOW_XS_QUERY } from '@/hooks/useBelowXs';
import { SIDE_PANEL_HEADER_CLASS } from '@/components/AgentTranscriptModal/RunViewControls';

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

function wrapperFor(props: { displayed?: boolean; desktop?: boolean } = {}) {
  return ({ children }: { children: ReactNode }) => <TopBarProvider {...props}>{children}</TopBarProvider>;
}

describe('TopBarProvider', () => {
  it('draws the bar, at its full height, outside any provider', () => {
    const { result } = renderHook(() => useTopBar());

    expect(result.current).toEqual({ isTopBarDisplayed: true, topBarHeight: TOP_BAR_HEIGHT, isDesktop: false });
  });

  it('draws the bar when the address does not ask otherwise', () => {
    const { result } = renderHook(() => useTopBar(), { wrapper: wrapperFor() });

    expect(result.current.isTopBarDisplayed).toBe(true);
    expect(result.current.topBarHeight).toBe(TOP_BAR_HEIGHT);
  });

  it('hides the bar, takes no height for it and knows it is the Desktop app when the address says is_desktop=1', () => {
    window.history.replaceState(null, '', '/?is_desktop=1');

    const { result } = renderHook(() => useTopBar(), { wrapper: wrapperFor() });

    expect(result.current).toEqual({ isTopBarDisplayed: false, topBarHeight: 0, isDesktop: true });
  });

  it('keeps knowing it is the Desktop app from the address the page was opened with', () => {
    window.history.replaceState(null, '', '/?is_desktop=1');
    const { result, rerender } = renderHook(() => useTopBar(), { wrapper: wrapperFor() });

    window.history.replaceState(null, '', '/sessions/abc');
    rerender();

    expect(result.current.isDesktop).toBe(true);
  });

  it('lets a host that is not a page decide whether it is the Desktop app instead of the address', () => {
    window.history.replaceState(null, '', '/?is_desktop=1');

    const { result } = renderHook(() => useTopBar(), { wrapper: wrapperFor({ desktop: false }) });

    expect(result.current.isDesktop).toBe(false);
  });

  it('keeps answering from the address the page was opened with when it said is_desktop=1', () => {
    window.history.replaceState(null, '', '/?is_desktop=1');
    const { result, rerender } = renderHook(() => useTopBar(), { wrapper: wrapperFor() });

    window.history.replaceState(null, '', '/sessions/abc');
    rerender();

    expect(result.current.isTopBarDisplayed).toBe(false);
  });

  it('hides the bar and takes no height for it when the address says the older top_bar_display=F', () => {
    window.history.replaceState(null, '', '/?top_bar_display=F');

    const { result } = renderHook(() => useTopBar(), { wrapper: wrapperFor() });

    expect(result.current).toEqual({ isTopBarDisplayed: false, topBarHeight: 0, isDesktop: false });
  });

  it('keeps answering from the address the page was opened with, however the address changes after', () => {
    // A navigation inside the app rewrites the query string. The bar coming back
    // the first time the user switched session would be the parameter not being
    // honoured.
    window.history.replaceState(null, '', '/?top_bar_display=F');
    const { result, rerender } = renderHook(() => useTopBar(), { wrapper: wrapperFor() });

    window.history.replaceState(null, '', '/sessions/abc');
    rerender();

    expect(result.current.isTopBarDisplayed).toBe(false);
  });

  it('lets a host that is not a page decide instead of the address', () => {
    window.history.replaceState(null, '', '/?top_bar_display=F');

    const { result } = renderHook(() => useTopBar(), { wrapper: wrapperFor({ displayed: true }) });

    expect(result.current.isTopBarDisplayed).toBe(true);
  });

  it('keeps the side panel header as high as the top bar, so the two bars read as one line across the window', () => {
    expect(SIDE_PANEL_HEADER_CLASS).toContain(`h-[${TOP_BAR_HEIGHT}px]`);
  });
});

describe('TopBarProvider below xs (#771)', () => {
  const original = window.matchMedia;
  afterEach(() => {
    window.matchMedia = original;
  });

  it('is as tall as its two rows, and follows the window as it is resized', () => {
    let narrow = true;
    const listeners = new Set<() => void>();
    window.matchMedia = vi.fn((query: string) => ({
      get matches() { return query === BELOW_XS_QUERY && narrow; },
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    })) as unknown as typeof window.matchMedia;
    const { result } = renderHook(() => useTopBar(), { wrapper: wrapperFor() });
    expect(result.current.topBarHeight).toBe(NARROW_TOP_BAR_HEIGHT);

    act(() => {
      narrow = false;
      listeners.forEach((listener) => listener());
    });

    expect(result.current.topBarHeight).toBe(TOP_BAR_HEIGHT);
  });
});
