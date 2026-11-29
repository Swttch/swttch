import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { useSettings } from '@/contexts/SettingsContext';
import { SettingKey } from '@/types/settings';
import {
  AUTO_SCROLL_THRESHOLD_DEFAULT,
  clampAutoScrollThreshold,
  glideStep,
  isReaderMovingDown,
  isReaderMovingUp,
  nextAutoFollow,
  prefersReducedMotion,
  shouldPullToBottom,
  shouldShowScrollToBottom,
} from '@/utils/autoScroll';
import { canWatchScrollBox, watchScrollBox } from '@/utils/watchScrollBox';
import { isCoveredByHost, subscribeShowing } from '@/utils/pageShowing';

/** How long scrolling has to pause before the position is written down. */
const SAVE_DEBOUNCE_MS = 300;

/** How many frames in a row the view has to stay as it was before the frame loop rests. */
const STILL_FRAMES_BEFORE_REST = 30;

/** What one frame takes, for the first frame after a rest: the time of the rest is not time a glide has to make up. */
const FRAME_MS = 16;

export interface UseAutoScrollOptions {
  /**
   * What is being shown: a session id, an agent id, an output file. A new value
   * starts over: the next content is positioned from scratch and following is
   * switched back on, because the old position belonged to something else.
   */
  resetKey: string | null | undefined;
  /**
   * Where the reading position is remembered, or null to remember nothing.
   *
   * Read once, the first time there is content to position, and removed as it
   * is read; written again 300ms after the user stops scrolling.
   */
  storageKey: string | null;
  /** There is something on screen to position. Nothing is positioned before. */
  hasContent: boolean;
  /**
   * Content is arriving live. Following glides to the new bottom while this
   * holds, and jumps there otherwise.
   */
  isStreaming: boolean;
  /**
   * Changes whenever the user sends something. A new non-null value switches
   * following back on even if the user had scrolled away, so the reply to
   * what they just sent is followed. Null is ignored.
   */
  rearmKey: string | null;
  /**
   * Position a scrolling element that replaced the previous one from scratch,
   * as on first load, instead of reading its fresh `scrollTop` of 0 as the user
   * scrolling to the top. Off unless asked for: the main chat's element never
   * changes, and leaving this off keeps its behaviour exactly as it was.
   */
  repositionOnRemount?: boolean;
}

export interface ScrollToBottomOptions {
  /**
   * Go straight to the bottom instead of gliding. For a screen whose content is not all drawn, where a glide
   * would cross stretches that are not held and stutter while they come in (the main chat, #680).
   */
  instant?: boolean;
}

export interface UseAutoScroll {
  /** Attach to the scrolling element. */
  scrollRef: RefObject<HTMLDivElement>;
  /** Whether the "Scroll to bottom" button should be on screen. */
  showScrollButton: boolean;
  /** Attach to the scrolling element's `onScroll`. Remembers the position. */
  handleScroll: () => void;
  /**
   * Glide to the bottom and follow again. What the "Scroll to bottom" button
   * does. Jumps instead when the system asks for reduced motion.
   */
  scrollToBottom: (options?: ScrollToBottomOptions) => void;
  /**
   * Stop following, for a control about to move the view away from the bottom
   * with a smooth scroll of the browser's own (a jump to a send). The follow
   * writes the scroll position every frame while it glides, and a write cancels
   * such a scroll, so following has to end before the jump starts.
   */
  releaseFollow: () => void;
  /**
   * The scroll position and content height as of the last frame.
   *
   * Exposed for a caller that moves the view itself (the main chat, when an
   * older page is put in above what is on screen): it reads where the view was
   * from here and writes the corrected position back, so the next frame does
   * not mistake that correction for the user scrolling.
   */
  prevScrollTopRef: MutableRefObject<number>;
  lastScrollHeightRef: MutableRefObject<number>;
  /** Whether the view is following the bottom right now. */
  autoFollowRef: MutableRefObject<boolean>;
}

/**
 * Keep a scrolling transcript at its newest content, the way the main chat
 * does, for every screen that shows one.
 *
 * Following tracks what the user meant, not where the view happens to be (see
 * `nextAutoFollow`): content growing below the fold does not switch it off,
 * only the user scrolling away past the "Auto-scroll resume distance" setting
 * does, and scrolling back within that distance switches it on again. The
 * check runs every animation frame rather than when data changes, because
 * content keeps growing after the data lands (markdown, code blocks, images
 * laying out), and a check that only ran once would miss all of that.
 *
 * The frames rest while nothing changes (#768): a frame asked for is a frame
 * the browser produces, so a loop with no end kept every chat tab drawing at
 * the display's rate. They run for as long as a reply streams, a glide is under
 * way or the view keeps changing, and start again when the element or what is in
 * it changes (see `watchScrollBox`) or the caller asks for something.
 *
 * While the IDE covers the page (see `isCoveredByHost`) nobody sees it move, so
 * each change gets one frame, with a jump where there would have been a glide.
 *
 * The frame loop, the first positioning, the remembered position and the
 * re-arming are the main chat's own code moved here unchanged; an equivalence
 * test (useAutoScroll.mainEquivalence.test.tsx) holds them to the version the
 * main chat ran before. Anything added for other screens is opt-in.
 */
export function useAutoScroll(options: UseAutoScrollOptions): UseAutoScroll {
  const { resetKey, storageKey, hasContent, isStreaming, rearmKey, repositionOnRemount = false } = options;

  // The same read the main chat has always made: a provider is required, and a
  // missing one throws rather than quietly falling back.
  const { settings } = useSettings();
  const autoScrollThreshold = clampAutoScrollThreshold(
    settings[SettingKey.AUTO_SCROLL_THRESHOLD] ?? AUTO_SCROLL_THRESHOLD_DEFAULT,
  );
  const repositionOnRemountRef = useRef(repositionOnRemount);
  repositionOnRemountRef.current = repositionOnRemount;

  const scrollRef = useRef<HTMLDivElement>(null);
  const isInitialScrollDoneRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The element positioned last, so a replacement can be told apart from it.
  const positionedElRef = useRef<HTMLElement | null>(null);

  // Refs to read fast-changing states inside requestAnimationFrame loop without re-registering it
  const hasContentRef = useRef(hasContent);
  const isStreamingRef = useRef(isStreaming);
  const storageKeyRef = useRef(storageKey);

  useEffect(() => {
    hasContentRef.current = hasContent;
    isStreamingRef.current = isStreaming;
    storageKeyRef.current = storageKey;
  }, [hasContent, isStreaming, storageKey]);

  // Auto-follow tracks user *intent*, not viewport position.
  const autoFollowRef = useRef(true);
  const prevScrollTopRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const [showScrollButton, setShowScrollButton] = useState(false);

  // The last rearmKey we re-armed auto-follow for, so a fresh send is detected
  // even after the user scrolled auto-follow off.
  const lastRearmKeyRef = useRef<string | null>(null);

  // When the reader last moved the view up, on the animation-frame clock. The
  // pull to the bottom waits while this is recent. -Infinity means "not lately".
  const lastReaderUpAtRef = useRef(-Infinity);

  // A glide to the bottom is under way: each frame moves the view a step (see
  // `glideStep`) until it arrives, the reader moves it up, or following stops.
  const glidingRef = useRef(false);
  // The previous frame's time, on the animation-frame clock, so a glide step
  // knows how long the frame took. Null before the first frame.
  const lastFrameAtRef = useRef<number | null>(null);

  // The frame loop is resting: no frame has been asked for since the last one.
  const restingRef = useRef(false);
  // `releaseFollow` was called while resting, when there was no recent frame to date it by.
  const releasedAtRestRef = useRef(false);
  // The element being watched for changes, so that its replacement can be noticed.
  const watchedElRef = useRef<HTMLElement | null>(null);
  // Starts the frame loop again. Set by the loop that is running.
  const wakeRef = useRef<() => void>(() => {});

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  // Track what is being shown
  useEffect(() => {
    isInitialScrollDoneRef.current = false;
    autoFollowRef.current = true;
    lastReaderUpAtRef.current = -Infinity;
    releasedAtRestRef.current = false;
    glidingRef.current = false;
  }, [resetKey]);

  // Re-arm auto-follow whenever the user sends something, even if they had
  // scrolled up and turned auto-follow off. This effect only writes refs, so it
  // never triggers an extra render.
  useEffect(() => {
    if (rearmKey && rearmKey !== lastRearmKeyRef.current) {
      lastRearmKeyRef.current = rearmKey;
      autoFollowRef.current = true;
      // Sending is the reader asking for the reply, so the pull must not wait on
      // a move up made just before.
      lastReaderUpAtRef.current = -Infinity;
      releasedAtRestRef.current = false;
    }
  }, [rearmKey]);

  // Drive auto-follow and scroll positioning from requestAnimationFrame
  useEffect(() => {
    let rafId = 0;
    let stillFrames = 0;
    // The view as the last frame left it.
    let lastView = '';
    let unwatch = () => {};

    const wake = () => {
      stillFrames = 0;
      if (rafId === 0) rafId = requestAnimationFrame(tick);
    };

    const tick = (now: number) => {
      rafId = 0;
      const resumed = restingRef.current;
      restingRef.current = false;
      if (releasedAtRestRef.current) {
        releasedAtRestRef.current = false;
        lastReaderUpAtRef.current = now - FRAME_MS;
      }

      const covered = isCoveredByHost();
      const el = scrollRef.current;
      if (el !== watchedElRef.current) {
        unwatch();
        watchedElRef.current = el;
        unwatch = el && canWatchScrollBox() ? watchScrollBox(el, wake) : () => {};
      }

      if (el) {
        if (repositionOnRemountRef.current && el !== positionedElRef.current) {
          // A new scrolling element starts at the top. Position it the way a
          // first load is positioned rather than reading that as a scroll.
          // The very first element needs nothing here: it is positioned anyway.
          if (positionedElRef.current !== null) isInitialScrollDoneRef.current = false;
          positionedElRef.current = el;
        }

        // 1. Initial scroll positioning (instant)
        if (!isInitialScrollDoneRef.current && hasContentRef.current && el.scrollHeight > 0) {
          const key = storageKeyRef.current;
          const cached = key ? localStorage.getItem(key) : null;
          if (key && cached) {
            const top = Number(cached);
            el.scrollTop = top;
            localStorage.removeItem(key);
            const cachedDist = el.scrollHeight - top - el.clientHeight;
            autoFollowRef.current = cachedDist <= autoScrollThreshold;
          } else {
            // Default: instant scroll to bottom
            el.scrollTop = el.scrollHeight;
            autoFollowRef.current = true;
          }
          isInitialScrollDoneRef.current = true;
          lastReaderUpAtRef.current = -Infinity;
          glidingRef.current = false;
          prevScrollTopRef.current = el.scrollTop;
          lastScrollHeightRef.current = el.scrollHeight;
        } else {
          // 2. Normal auto-scroll follow
          const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
          const grew = el.scrollHeight !== lastScrollHeightRef.current;
          const contentShrank = el.scrollHeight < lastScrollHeightRef.current;
          const moved = el.scrollTop - prevScrollTopRef.current;
          // The browser lowers scrollTop by itself when content goes away (a page of a long conversation let
          // go of, a block collapsing), and a glide under way crosses such frames often. A frame in which
          // the content got shorter is the content moving, never the reader, so a move down in it still
          // counts but a move up does not: read as the reader it would end following and cut the glide
          // short, and the button would stop part of the way down (#680).
          const delta = contentShrank && moved < 0 ? 0 : moved;
          const next = nextAutoFollow(autoFollowRef.current, delta, dist, autoScrollThreshold);
          autoFollowRef.current = next;

          const show = shouldShowScrollToBottom(next, hasContentRef.current, dist, autoScrollThreshold);
          setShowScrollButton(prev => (prev === show ? prev : show));

          if (isReaderMovingUp(delta, contentShrank)) {
            lastReaderUpAtRef.current = now;
            // The reader took the view: a glide under way gives it up at once.
            glidingRef.current = false;
          } else if (isReaderMovingDown(delta)) {
            lastReaderUpAtRef.current = -Infinity;
          }
          if (!next) glidingRef.current = false;
          if (!glidingRef.current && shouldPullToBottom(next, grew, dist, now - lastReaderUpAtRef.current)) {
            // A glide while streaming, a jump otherwise. Never the browser's
            // smooth scroll: it starts from the position the page holds, which
            // in a busy page is far behind the screen, and each new one snapped
            // the view back to it (#701).
            if (isStreamingRef.current && !prefersReducedMotion()) glidingRef.current = true;
            else el.scrollTo({ top: el.scrollHeight, behavior: 'auto' });
          }
          if (glidingRef.current && covered) {
            glidingRef.current = false;
            el.scrollTop = el.scrollHeight - el.clientHeight;
          }
          if (glidingRef.current) {
            const bottom = el.scrollHeight - el.clientHeight;
            const gap = bottom - el.scrollTop;
            if (gap <= 0.5) {
              // Within half a pixel: land on the bottom exactly and stop, rather
              // than leave a fraction a rounded scrollTop would never close.
              if (gap > 0) el.scrollTop = bottom;
              glidingRef.current = false;
            } else {
              const sinceLastFrame = lastFrameAtRef.current === null ? 0 : now - lastFrameAtRef.current;
              el.scrollTop = el.scrollTop + glideStep(gap, resumed ? FRAME_MS : sinceLastFrame);
            }
          }
          lastScrollHeightRef.current = el.scrollHeight;
          // Read back after the glide's own step, so the next frame's `delta` is
          // only what someone else did to the view.
          prevScrollTopRef.current = el.scrollTop;
        }
      }
      lastFrameAtRef.current = now;

      // With no element to watch, or no way to watch one, only a next frame can find out what changed.
      if (el && canWatchScrollBox()) {
        const view = `${el.scrollTop} ${el.scrollHeight} ${el.clientHeight}`;
        // A glide under way moves the view in every frame, so it shows here too.
        const busy = isStreamingRef.current || view !== lastView;
        lastView = view;
        stillFrames = busy ? 0 : stillFrames + 1;
        if (covered || stillFrames >= STILL_FRAMES_BEFORE_REST) {
          restingRef.current = true;
          return;
        }
      }
      // Something in this frame may have asked for the next one already.
      if (rafId === 0) rafId = requestAnimationFrame(tick);
    };

    wakeRef.current = wake;
    wake();
    // Shown again, the frames a streaming reply needs start with it.
    const unsubscribe = subscribeShowing(wake);
    return () => {
      unsubscribe();
      cancelAnimationFrame(rafId);
      unwatch();
      watchedElRef.current = null;
      wakeRef.current = () => {};
    };
  }, [autoScrollThreshold]);

  // What the loop reads from its caller changed, which the element may show nothing of.
  useEffect(() => {
    wakeRef.current();
  }, [resetKey, storageKey, hasContent, isStreaming, rearmKey]);

  // A render may have put another scrolling element in place of the watched one.
  useEffect(() => {
    if (scrollRef.current !== watchedElRef.current) wakeRef.current();
  });

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;

    // Debounced save scroll position to localStorage
    if (storageKey) {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        localStorage.setItem(storageKey, String(el.scrollTop));
      }, SAVE_DEBOUNCE_MS);
    }
  }, [storageKey]);

  const scrollToBottom = useCallback((options?: ScrollToBottomOptions) => {
    const el = scrollRef.current;
    if (!el) return;
    // Pressing the button is the user asking to follow the bottom again, so
    // following is on at once rather than once the view is back within the
    // resume distance, and the glide that takes the view down is the follow's
    // own (#701): during a reply it carries straight on into following it.
    autoFollowRef.current = true;
    lastReaderUpAtRef.current = -Infinity;
    releasedAtRestRef.current = false;
    if (options?.instant || prefersReducedMotion()) {
      glidingRef.current = false;
      el.scrollTo({ top: el.scrollHeight, behavior: 'auto' });
    } else {
      glidingRef.current = true;
    }
    wakeRef.current();
  }, []);

  const releaseFollow = useCallback(() => {
    autoFollowRef.current = false;
    glidingRef.current = false;
    // Counted as the reader moving the view up, so the pull also waits out the
    // hold time while the jump has not yet carried the view away from the bottom.
    if (restingRef.current) releasedAtRestRef.current = true;
    else lastReaderUpAtRef.current = lastFrameAtRef.current ?? -Infinity;
    wakeRef.current();
  }, []);

  return {
    scrollRef,
    showScrollButton,
    handleScroll,
    scrollToBottom,
    releaseFollow,
    prevScrollTopRef,
    lastScrollHeightRef,
    autoFollowRef,
  };
}
