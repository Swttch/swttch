import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import Tippy from '@tippyjs/react/headless';
import type { Instance } from 'tippy.js';
import { Tag } from '@/pages/ChatPage/ChatInput/Tag';
import { useChatStreamContext } from '@/contexts/ChatStreamContext';
import {
  calculateAutoCompactRemainingPercent,
  calculateContextWindowPercent,
  formatTokenCount,
} from '@/utils/contextWindow';
import { useContextWindowProbe } from '@/hooks/useContextWindowProbe';
import { useTranslation } from '@/i18n';
import { useSettings } from '@/contexts/SettingsContext';
import { isMobile } from '@/config/environment';
import { SettingKey, ContextBadgeDisplay } from '@/types/settings';

interface Props {
  onClick?: () => void;
  disabled?: boolean;
}

const DONUT_RADIUS = 7;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

/** A ring that fills clockwise from the top as `percent` (0-100) grows. */
function Donut({ percent }: { percent: number }) {
  return (
    // Sits in a slot one line tall (1lh), so the tag does not shrink to the ring's own height
    // when the number is hidden on narrow widths and stays as tall as the model tag.
    <span className="inline-flex items-center shrink-0 h-[1lh]">
      <svg className="context-donut w-[18px] h-[18px] -rotate-90" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <circle cx="10" cy="10" r={DONUT_RADIUS} stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
        <circle
          className="context-donut-fill"
          cx="10"
          cy="10"
          r={DONUT_RADIUS}
          stroke="currentColor"
          strokeWidth="3"
          strokeDasharray={DONUT_CIRCUMFERENCE}
          strokeDashoffset={DONUT_CIRCUMFERENCE * (1 - percent / 100)}
        />
      </svg>
    </span>
  );
}

// The box is as wide as its widest part, so the display switch never sticks out of it whatever
// the language or font size (#736). Only the window's own width stops it growing (the UI zoom is
// taken out of `vw` by postcss-viewport-zoom.js). Korean wraps between words only; Japanese and
// Chinese keep the default, as their sentences have no spaces to wrap at.
const TOOLTIP_CLASS =
  'bg-surface-overlay border border-border-default rounded-md px-3 py-2 text-xs text-text-primary shadow-lg w-max max-w-[calc(100vw-1rem)] [&:lang(ko)]:break-keep';

// The sentences do not widen the box past 260px (minus its padding and border): they wrap there,
// and fill the box when the switch below has made it wider.
const TOOLTIP_TEXT_CLASS = 'w-max max-w-[calc(260px-1.5rem-2px)] min-w-full';

const DISPLAY_CHOICES: { value: ContextBadgeDisplay; labelKey: string }[] = [
  { value: ContextBadgeDisplay.PERCENT, labelKey: 'chatInput.contextWindow.displayPercent' },
  { value: ContextBadgeDisplay.TOKENS, labelKey: 'chatInput.contextWindow.displayTokens' },
  { value: ContextBadgeDisplay.NONE, labelKey: 'chatInput.contextWindow.displayNone' },
];

/**
 * The tooltip's own switch for what the badge writes next to its ring, the same
 * setting the settings page edits (#328). Kept apart from the compact line by a
 * rule and a margin so a press meant for "click to compact" cannot land on it.
 */
function DisplayChoice({ current, onChange }: { current: ContextBadgeDisplay; onChange: (v: ContextBadgeDisplay) => void }) {
  const { t } = useTranslation('chat');
  return (
    // Wraps only when the box has reached the window's width and the row still does not fit.
    <div className="mt-2 pt-2 border-t border-border-default flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span className="text-text-secondary text-[0.7692rem] shrink-0">{t('chatInput.contextWindow.displayLabel')}</span>
      <div role="radiogroup" aria-label={t('chatInput.contextWindow.displayLabel')} className="flex flex-wrap justify-end gap-0.5 ml-auto">
        {DISPLAY_CHOICES.map(({ value, labelKey }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={current === value}
            onClick={() => onChange(value)}
            className={`px-1.5 py-[1px] rounded text-[0.7692rem] whitespace-nowrap transition-colors ${
              current === value ? 'bg-surface-hover text-text-primary' : 'text-text-secondary hover:bg-surface-hover'
            }`}
          >
            {t(labelKey)}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Whether a press on the badge only opens its box: on a phone, and under a finger or a pen anywhere else. There is no
 * hover there, so pressing the ring is the only way to find out what it is, and such a press must not compact: that
 * cannot be undone. The box offers a button instead. A mouse and the keyboard keep compacting on the press.
 */
function usePressOpensBox() {
  const phone = isMobile();
  const [byFinger, setByFinger] = useState(false);
  // The click handler reads this one: it must know about the press that is making the click.
  const latest = useRef(false);
  const set = (value: boolean) => {
    latest.current = value;
    setByFinger(value);
  };
  const notePointer = (e: ReactPointerEvent) => set(e.pointerType === 'touch' || e.pointerType === 'pen');
  // The box is opened by hand then: it must not hang on a browser making up a hover out of a tap.
  const box = useRef<Instance | null>(null);
  // A box opened by hand is not closed by tippy, and a finger leaves no pointer behind to move away: while the box
  // shows, a press anywhere else closes it. A pointer event is what iOS Safari sends for a press on plain content.
  const stopWatching = useRef<() => void>(() => {});
  const watchOutside = (shown: Instance) => {
    stopWatching.current();
    const close = (e: Event) => {
      const target = e.target as Node;
      if (!shown.popper.contains(target) && !(shown.reference as Element).contains(target)) shown.hide();
    };
    document.addEventListener('pointerdown', close, true);
    stopWatching.current = () => document.removeEventListener('pointerdown', close, true);
  };
  useEffect(() => () => stopWatching.current(), []);
  return {
    opensBox: phone || byFinger,
    isOpeningClick: () => phone || latest.current,
    closeBox: () => box.current?.hide(),
    boxProps: {
      onCreate: (created: Instance) => {
        box.current = created;
      },
      onShow: watchOutside,
      onHide: () => stopWatching.current(),
    },
    badgeProps: {
      // iOS Safari sends a click only to what is marked as pressable, and a greyed-out badge lets the press through to
      // this wrapper.
      className: `context-badge flex items-center max-xs:hidden${phone ? ' cursor-pointer' : ''}`,
      onPointerEnter: notePointer,
      onPointerDown: notePointer,
      onKeyDown: () => set(false),
      onClick: () => {
        if (phone || latest.current) box.current?.show();
      },
    },
  };
}

/** The box's own way to compact, where a press on the badge does not. Greyed out when compacting is not offered. */
function CompactButton({ onClick }: { onClick?: () => void }) {
  const { t } = useTranslation('chat');
  return (
    <button
      type="button"
      disabled={!onClick}
      onClick={onClick}
      className="mt-2 w-full rounded-md bg-surface-hover px-2 py-1.5 text-xs text-text-primary transition-colors enabled:hover:bg-surface-pressed disabled:text-text-tertiary disabled:cursor-default"
    >
      {t('chatInput.contextWindow.compactNow')}
    </button>
  );
}

export function ContextWindowTag(props: Props) {
  const { onClick, disabled = false } = props;
  const { t } = useTranslation('chat');
  const { contextWindowUsage } = useChatStreamContext();
  useContextWindowProbe();
  const press = usePressOpensBox();
  const { settings, updateSetting } = useSettings();
  const display = settings[SettingKey.CONTEXT_BADGE_DISPLAY] ?? ContextBadgeDisplay.PERCENT;
  const choice = (
    <DisplayChoice current={display} onChange={(next) => void updateSetting(SettingKey.CONTEXT_BADGE_DISPLAY, next)} />
  );

  const totalTokens = contextWindowUsage?.totalTokens ?? 0;
  const contextWindow = contextWindowUsage?.contextWindow ?? 0;
  const maxOutputTokens = contextWindowUsage?.maxOutputTokens ?? 0;

  // The CLI reports the window size only when a turn ends (a new session, or one just loaded).
  // Rather than draw a wrong share against a guessed size (200k and the like), show the state as
  // it is: 0% when no tokens are used, and the used token count in place of a percentage when
  // the session has history but its window is still unknown (#328).
  if (contextWindow <= 0) {
    // A share cannot be written without the window, so the percent choice leaves the ring alone
    // (0% when nothing is used yet, which needs no window to be true) rather than guess one.
    const pendingText =
      display === ContextBadgeDisplay.TOKENS
        ? formatTokenCount(totalTokens)
        : display === ContextBadgeDisplay.PERCENT && totalTokens === 0
          ? '0%'
          : '';
    return (
      <Tippy
        placement="top"
        interactive
        interactiveBorder={8}
        delay={[0, 100]}
        appendTo={() => document.body}
        {...press.boxProps}
        render={(attrs) => (
          <div className={TOOLTIP_CLASS} {...attrs}>
            <div className={TOOLTIP_TEXT_CLASS}>
              <p>{t('chatInput.contextWindow.pending', { used: formatTokenCount(totalTokens) })}</p>
            </div>
            {press.opensBox && <CompactButton />}
            {choice}
          </div>
        )}
      >
        <div {...press.badgeProps}>
          {/* A disabled button swallows a tap; letting it through is what opens the box under a finger. */}
          <Tag disabled className="!px-[3px] disabled:pointer-events-none">
            <Donut percent={0} />
            {pendingText && <span className="context-badge-text max-sm:hidden pb-px">{pendingText}</span>}
          </Tag>
        </div>
      </Tippy>
    );
  }

  // The tag shows a whole percent and the tooltip title one decimal, both cut off, never rounded.
  const percent = calculateContextWindowPercent(totalTokens, contextWindow, 0);
  const precisePercent = calculateContextWindowPercent(totalTokens, contextWindow, 1);
  const remainingUntilCompact = calculateAutoCompactRemainingPercent(totalTokens, contextWindow, maxOutputTokens);
  const isClickable = !disabled && percent >= 10;

  const badgeText =
    display === ContextBadgeDisplay.PERCENT
      ? `${percent}%`
      : display === ContextBadgeDisplay.TOKENS
        ? formatTokenCount(totalTokens)
        : '';

  return (
    <Tippy
      placement="top"
      interactive
      interactiveBorder={8}
      delay={[0, 100]}
      appendTo={() => document.body}
      {...press.boxProps}
      render={(attrs) => (
        <div className={TOOLTIP_CLASS} {...attrs}>
          <div className={TOOLTIP_TEXT_CLASS}>
            <p className="text-[0.9231rem]">
              {t('chatInput.contextWindow.title', {
                used: formatTokenCount(totalTokens),
                total: formatTokenCount(contextWindow),
                percent: precisePercent.toFixed(1),
              })}
            </p>
            {maxOutputTokens > 0 && (
              <p className="text-text-secondary mt-1 text-[0.7692rem]">
                {t('chatInput.contextWindow.remaining', { percent: Math.max(remainingUntilCompact, 0) })}
              </p>
            )}
            {isClickable && !press.opensBox && (
              <p className="text-text-secondary mt-1 text-[0.7692rem]">{t('chatInput.contextWindow.clickToCompact')}</p>
            )}
          </div>
          {press.opensBox && (
            <CompactButton
              onClick={isClickable ? () => { press.closeBox(); onClick?.(); } : undefined}
            />
          )}
          {choice}
        </div>
      )}
    >
      <div {...press.badgeProps}>
        <Tag
          onClick={isClickable ? () => { if (!press.isOpeningClick()) onClick?.(); } : undefined}
          disabled={!isClickable}
          className="!px-[3px] disabled:pointer-events-none"
        >
          <Donut percent={percent} />
          {badgeText && <span className="context-badge-text max-sm:hidden pb-px">{badgeText}</span>}
        </Tag>
      </div>
    </Tippy>
  );
}
