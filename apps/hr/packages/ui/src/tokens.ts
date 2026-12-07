/**
 * ARTPARK OS design tokens — the typed mirror of the `:root` custom properties in
 * `styles/styles.css` (ported verbatim from the v8 prototype). These feed the Tailwind
 * preset (`tailwind-preset.ts`). `tokens.test.ts` guards that the values here stay in
 * agreement with the documented brand palette — v8 is the spec.
 */

/** Canonical brand + neutral colors. Hex values match the v8 `:root` block. */
export const colors = {
  artBlue: '#3213b7',
  artBlueDeep: '#1f0a8a',
  artLight: '#aafcf0',
  artBlack: '#242424',
  artWhite: '#ffffff',
  artViolet: '#6b5cff',
  artCoral: '#ff5a5f',
  artAmber: '#ffb703',
  artAmberMuted: '#b7a06a',
  artGreen: '#2f6f62',
  redText: '#c0392b',
  text: '#242424',
  textMuted: '#4a4a52',
  textSoft: '#8a8a92',
  border: '#e3e3e8',
  borderStrong: '#c8c8d0',
  borderSoft: '#e3e3e8',
  bgSoft: '#f6f6f8',
  bgTint: '#f1efff',
  gray100: '#ececf2',
} as const;

/** The 6-tone system (badges/chips). Each tone carries bg / border / text. */
export const tones = {
  slate: { bg: '#f6f6f8', border: '#e3e3e8', text: '#4a4a52' },
  amber: { bg: '#fff8e6', border: '#f6d98a', text: '#9a6206' },
  purple: { bg: '#f1efff', border: '#d6cfff', text: '#6b5cff' },
  green: { bg: '#eef5f1', border: '#bcd7cd', text: '#2f6f62' },
  blue: { bg: '#efecfb', border: '#cdc4f1', text: '#1f0a8a' },
  red: { bg: '#fff0f0', border: '#f8c2c4', text: '#d23b40' },
} as const;

/** Radius scale — 2px everywhere, 3px on 2xl/3xl, 999px pill for badges. */
export const radius = {
  DEFAULT: '2px',
  sm: '2px',
  md: '2px',
  lg: '2px',
  xl: '2px',
  '2xl': '3px',
  '3xl': '3px',
  full: '999px',
} as const;

/** No box shadows except the modal shadow. */
export const boxShadow = {
  sm: 'none',
  DEFAULT: 'none',
  md: 'none',
  lg: 'none',
  xl: 'none',
  '2xl': 'none',
  modal: '0 20px 60px rgba(36, 36, 36, 0.15)',
} as const;

/** Font stacks — Open Sans body, Trebuchet MS display (system fallback, no webfont). */
export const fontFamily = {
  display: ['Trebuchet MS', 'Lucida Grande', 'Tahoma', 'sans-serif'],
  body: ['Open Sans', 'system-ui', 'sans-serif'],
} as const;

/** Focus ring used by form fields. */
export const focusRing = '0 0 0 3px rgba(50, 19, 183, 0.15)';

export const tokens = {
  colors,
  tones,
  radius,
  boxShadow,
  fontFamily,
  focusRing,
} as const;

export type Tokens = typeof tokens;
export type ToneName = keyof typeof tones;
