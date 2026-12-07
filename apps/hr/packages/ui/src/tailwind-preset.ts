import type { Config } from 'tailwindcss';
import { colors, radius, boxShadow, fontFamily, tones } from './tokens.js';

/**
 * Shared ARTPARK OS Tailwind preset — consumed by every SPA (talent + hiring). The package
 * is ESM, so consume it from an ESM Tailwind config (`tailwind.config.ts`/`.mjs`):
 *
 *   import artparkPreset from '@artpark/ui/tailwind-preset';
 *   export default { presets: [artparkPreset], content: [...] };
 *
 * (Do NOT `require()` it — the built module is ESM and require-of-ESM throws.) Mirrors the v8 prototype's
 * `tailwind.config.extend` (radius 2px / 2xl-3xl 3px, all shadows none, palette) and
 * additionally exposes the full token palette + tone system as Tailwind colors so app
 * markup can use `text-art-blue`, `bg-tone-purple-bg`, etc.
 */
const preset = {
  theme: {
    extend: {
      colors: {
        'art-blue': colors.artBlue,
        'art-blue-deep': colors.artBlueDeep,
        'art-light': colors.artLight,
        'art-black': colors.artBlack,
        'art-white': colors.artWhite,
        'art-violet': colors.artViolet,
        'art-coral': colors.artCoral,
        'art-amber': colors.artAmber,
        'art-amber-muted': colors.artAmberMuted,
        'art-green': colors.artGreen,
        text: colors.text,
        'text-muted': colors.textMuted,
        'text-soft': colors.textSoft,
        border: colors.border,
        'border-strong': colors.borderStrong,
        'border-soft': colors.borderSoft,
        'bg-soft': colors.bgSoft,
        'bg-tint': colors.bgTint,
        tone: {
          'slate-bg': tones.slate.bg,
          'slate-border': tones.slate.border,
          'slate-text': tones.slate.text,
          'amber-bg': tones.amber.bg,
          'amber-border': tones.amber.border,
          'amber-text': tones.amber.text,
          'purple-bg': tones.purple.bg,
          'purple-border': tones.purple.border,
          'purple-text': tones.purple.text,
          'green-bg': tones.green.bg,
          'green-border': tones.green.border,
          'green-text': tones.green.text,
          'blue-bg': tones.blue.bg,
          'blue-border': tones.blue.border,
          'blue-text': tones.blue.text,
          'red-bg': tones.red.bg,
          'red-border': tones.red.border,
          'red-text': tones.red.text,
        },
        // v8 config overrides — keep utility colors on brand.
        indigo: { 50: colors.bgTint },
        gray: { 50: colors.bgSoft, 100: colors.gray100 },
      },
      borderRadius: {
        DEFAULT: radius.DEFAULT,
        sm: radius.sm,
        md: radius.md,
        lg: radius.lg,
        xl: radius.xl,
        '2xl': radius['2xl'],
        '3xl': radius['3xl'],
      },
      boxShadow: {
        sm: boxShadow.sm,
        DEFAULT: boxShadow.DEFAULT,
        md: boxShadow.md,
        lg: boxShadow.lg,
        xl: boxShadow.xl,
        '2xl': boxShadow['2xl'],
        modal: boxShadow.modal,
      },
      fontFamily: {
        display: [...fontFamily.display],
        body: [...fontFamily.body],
      },
    },
  },
} satisfies Partial<Config>;

export default preset;
