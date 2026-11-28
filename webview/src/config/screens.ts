/**
 * The responsive breakpoints, in order, written once: Tailwind builds its `sm:` / `max-xs:` classes and the
 * `theme('screens.*')` of the style sheets from these, and scripts that must know the width read them here.
 *
 * `2xs` and `xs` stand below Tailwind's default `sm`, so the whole map is given (extending it would emit them after
 * the larger ones and break the mobile-first order).
 */
export const SCREENS = {
  '2xs': '320px',
  xs: '440px',
  sm: '640px',
  md: '768px',
  lg: '1024px',
  xl: '1280px',
  '2xl': '1536px',
} as const;
