/**
 * The colours and fonts a visual is drawn with. A visual's code names them as CSS variables
 * (`var(--surface-2)`, `var(--text-secondary)`), the names `read_me` gives Claude, and its frame has no access to
 * the chat's own styles, so the values are read from the chat's theme and handed to the frame.
 */
export interface VisualTheme {
  dark: boolean;
  vars: Record<string, string>;
}

/** The hues a diagram colours its boxes with (`class="c-teal"`): steps 50, 200, 600 and 800 of each. */
export const VISUAL_RAMPS: Record<string, { s50: string; s100: string; s200: string; s600: string; s800: string }> = {
  purple: { s50: '#eeedfe', s100: '#cecbf6', s200: '#afa9ec', s600: '#534ab7', s800: '#3c3489' },
  teal: { s50: '#e1f5ee', s100: '#9fe1cb', s200: '#5dcaa5', s600: '#0f6e56', s800: '#085041' },
  coral: { s50: '#faece7', s100: '#f5c4b3', s200: '#f0997b', s600: '#993c1d', s800: '#712b13' },
  pink: { s50: '#fbeaf0', s100: '#f4c0d1', s200: '#ed93b1', s600: '#993556', s800: '#72243e' },
  gray: { s50: '#f1efe8', s100: '#d3d1c7', s200: '#b4b2a9', s600: '#5f5e5a', s800: '#444441' },
  blue: { s50: '#e6f1fb', s100: '#b5d4f4', s200: '#85b7eb', s600: '#185fa5', s800: '#0c447c' },
  green: { s50: '#eaf3de', s100: '#c0dd97', s200: '#97c459', s600: '#3b6d11', s800: '#27500a' },
  amber: { s50: '#faeeda', s100: '#fac775', s200: '#ef9f27', s600: '#854f0b', s800: '#633806' },
  red: { s50: '#fcebeb', s100: '#f7c1c1', s200: '#f09595', s600: '#a32d2d', s800: '#791f1f' },
};

/** The colours that do not follow the page behind them, in each scheme: the values Claude Desktop's frame computes. */
const SCHEME = {
  light: {
    text: '#0b0b0b',
    secondary: '#52514e',
    muted: '#898781',
    // Borders and neutral washes are this ink, thinned.
    ink: '#0b0b0b',
    fillPrimary: '#0b0b0b',
    onPrimary: '#ffffff',
    status: {
      accent: { text: '#184f95', bg: '#cde2fb', border: '#86b6ef' },
      success: { text: '#006300', bg: '#caeac7', border: '#73cb6d' },
      warning: { text: '#734500', bg: '#f9dca4', border: '#eda100' },
      danger: { text: '#8e2626', bg: '#fad6d6', border: '#f09595' },
    },
  },
  dark: {
    text: '#f0efec',
    secondary: '#c3c2b7',
    muted: '#898781',
    ink: '#ffffff',
    fillPrimary: '#ffffff',
    onPrimary: '#0b0b0b',
    status: {
      accent: { text: '#6da7ec', bg: '#032042', border: '#0d366b' },
      success: { text: '#0ca30c', bg: '#11260f', border: '#074506' },
      warning: { text: '#db9300', bg: '#311a00', border: '#512e00' },
      danger: { text: '#ec7e7e', bg: '#3c0e0e', border: '#641919' },
    },
  },
};

const SPACING = {
  '--radius': '8px',
  '--pad-sm': '8px',
  '--pad-md': '12px',
  '--pad-lg': '16px',
  '--pad-xl': '24px',
  '--gap-xs': '8px',
  '--gap-sm': '12px',
  '--gap-md': '16px',
  '--gap-lg': '28px',
  '--gap-xl': '40px',
  '--h-control': '32px',
};

function mix(color: string, percent: number, base: string): string {
  return `color-mix(in srgb, ${color} ${percent}%, ${base})`;
}

export function buildVisualTheme(read: (name: string) => string, dark: boolean, fontFamily: string): VisualTheme {
  const scheme = dark ? SCHEME.dark : SCHEME.light;
  const page = read('--surface-base') || (dark ? '#191919' : '#ffffff');
  // The IDE's own text colour wins over the scheme's, as it does in the chat.
  const ideText = read('--ccg-ide-editor-fg-rgb');
  const text = ideText ? `rgb(${ideText})` : scheme.text;
  const ink = (percent: number) => mix(scheme.ink, percent, 'transparent');

  const vars: Record<string, string> = {
    '--text-primary': text,
    '--text-secondary': scheme.secondary,
    '--text-muted': scheme.muted,
    '--text-disabled': ink(35),
    // The steps of the surface, taken from the page behind so an IDE's own colours carry through: 0 is the ground of
    // a mock-up, 2 is a card on it. On Desktop's dark page they come out as its #0b0b0b, #151515, #1a1a19, #20201f.
    '--surface-0': dark ? mix('#000000', 56, page) : mix(scheme.ink, 2.5, page),
    '--surface-1': dark ? mix('#000000', 16, page) : mix(scheme.ink, 1, page),
    '--surface-2': dark ? mix(scheme.ink, 0.4, page) : page,
    '--surface-3': dark ? mix(scheme.ink, 3, page) : page,
    '--border': ink(10),
    '--border-strong': ink(20),
    '--border-stronger': ink(40),
    '--bg-neutral': ink(5),
    '--bg-accent-muted': mix(scheme.status.accent.bg, 50, 'transparent'),
    '--fill-ghost-hover': ink(dark ? 7.5 : 5),
    '--fill-primary': scheme.fillPrimary,
    '--on-primary': scheme.onPrimary,
    '--fill-accent': '#2a78d6',
    '--on-accent': '#ffffff',
    '--font-sans': fontFamily || 'ui-sans-serif, system-ui, sans-serif',
    '--font-voice': 'ui-serif, Georgia, "Times New Roman", serif',
    '--font-mono': read('--user-font-code') || read('--ide-font-code') || 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    ...SPACING,
    // The page behind the visual, for a copied picture or a downloaded file, which have no chat around them.
    '--ccg-page': page,
  };
  for (const [name, status] of Object.entries(scheme.status)) {
    vars[`--text-${name}`] = status.text;
    vars[`--bg-${name}`] = status.bg;
    vars[`--border-${name}`] = status.border;
  }
  for (const [name, ramp] of Object.entries(VISUAL_RAMPS)) {
    vars[`--ramp-${name}-fill`] = dark ? ramp.s800 : ramp.s50;
    vars[`--ramp-${name}-stroke`] = dark ? ramp.s200 : ramp.s600;
    vars[`--ramp-${name}-title`] = dark ? ramp.s100 : ramp.s800;
    vars[`--ramp-${name}-sub`] = dark ? ramp.s200 : ramp.s600;
  }
  return { dark, vars };
}

/** The theme the chat is drawn in now. */
export function readVisualTheme(): VisualTheme {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  return buildVisualTheme(
    (name) => style.getPropertyValue(name).trim(),
    root.classList.contains('dark'),
    getComputedStyle(document.body).fontFamily,
  );
}
