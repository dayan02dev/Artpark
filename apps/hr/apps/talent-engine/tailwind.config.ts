import type { Config } from 'tailwindcss';
// The ARTPARK OS design system ships its Tailwind theme as an ESM preset — see packages/ui.
// This config is ESM (the package is "type": "module"), so we import (never require) the preset.
import artparkPreset from '@artpark/ui/tailwind-preset';

export default {
  presets: [artparkPreset],
  content: [
    './index.html',
    './src/**/*.{ts,tsx}',
    // Scan the design-system source so classes used only inside @artpark/ui components are kept.
    '../../packages/ui/src/**/*.{ts,tsx}',
  ],
} satisfies Config;
