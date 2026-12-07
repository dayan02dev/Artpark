import { describe, it, expect } from 'vitest';
import { colors, tones, radius, boxShadow, focusRing, type ToneName } from './tokens.js';
import preset from './tailwind-preset.js';

/**
 * Guards that the typed tokens (which feed the Tailwind preset) stay in agreement with the
 * documented ARTPARK OS brand palette — v8 is the spec. If any hex/radius/shadow drifts,
 * this fails before it can silently break visual parity.
 */
describe('design tokens', () => {
  it('matches the canonical brand colors', () => {
    expect(colors.artBlue).toBe('#3213b7');
    expect(colors.artBlueDeep).toBe('#1f0a8a');
    expect(colors.artLight).toBe('#aafcf0');
    expect(colors.artBlack).toBe('#242424');
    expect(colors.artViolet).toBe('#6b5cff');
    expect(colors.artCoral).toBe('#ff5a5f');
    expect(colors.artAmber).toBe('#ffb703');
    expect(colors.artGreen).toBe('#2f6f62');
    expect(colors.borderStrong).toBe('#c8c8d0');
    expect(colors.bgSoft).toBe('#f6f6f8');
    expect(colors.bgTint).toBe('#f1efff');
    expect(colors.gray100).toBe('#ececf2');
  });

  it('has all 6 tones with bg/border/text triplets', () => {
    const names = Object.keys(tones);
    expect(names).toEqual(['slate', 'amber', 'purple', 'green', 'blue', 'red']);
    for (const tone of Object.values(tones)) {
      expect(tone.bg).toMatch(/^#[0-9a-f]{6}$/);
      expect(tone.border).toMatch(/^#[0-9a-f]{6}$/);
      expect(tone.text).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(tones.purple.text).toBe('#6b5cff');
    expect(tones.blue.text).toBe('#1f0a8a');
  });

  it('uses 2px radii (3px on 2xl/3xl) and a 999px pill', () => {
    expect(radius.DEFAULT).toBe('2px');
    expect(radius.lg).toBe('2px');
    expect(radius['2xl']).toBe('3px');
    expect(radius.full).toBe('999px');
  });

  it('has no box shadows except the modal shadow', () => {
    expect(boxShadow.DEFAULT).toBe('none');
    expect(boxShadow.lg).toBe('none');
    expect(boxShadow.modal).toBe('0 20px 60px rgba(36, 36, 36, 0.15)');
  });

  it('uses the canonical focus ring', () => {
    expect(focusRing).toBe('0 0 0 3px rgba(50, 19, 183, 0.15)');
  });
});

describe('tailwind preset', () => {
  const extend = preset.theme?.extend;

  it('exposes the brand colors mapped from tokens', () => {
    const c = extend?.colors as Record<string, unknown>;
    expect(c['art-blue']).toBe(colors.artBlue);
    expect(c['art-blue-deep']).toBe(colors.artBlueDeep);
    expect(c['border-strong']).toBe(colors.borderStrong);
  });

  it('exposes every brand + neutral color from the token palette', () => {
    const c = extend?.colors as Record<string, unknown>;
    // Each entry the preset advertises must trace back to the exact token value so app
    // markup like `text-art-violet` / `bg-tint` can never drift from the brand source.
    const expected: Record<string, string> = {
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
      'text-muted': colors.textMuted,
      'text-soft': colors.textSoft,
      border: colors.border,
      'border-strong': colors.borderStrong,
      'border-soft': colors.borderSoft,
      'bg-soft': colors.bgSoft,
      'bg-tint': colors.bgTint,
    };
    for (const [key, value] of Object.entries(expected)) {
      expect(c[key]).toBe(value);
    }
  });

  it('exposes the full 6-tone system (bg/border/text) mapped from tokens', () => {
    const c = extend?.colors as Record<string, unknown>;
    const tone = c['tone'] as Record<string, unknown>;
    const toneNames: ToneName[] = ['slate', 'amber', 'purple', 'green', 'blue', 'red'];
    for (const name of toneNames) {
      const triplet = tones[name];
      expect(tone[`${name}-bg`]).toBe(triplet.bg);
      expect(tone[`${name}-border`]).toBe(triplet.border);
      expect(tone[`${name}-text`]).toBe(triplet.text);
    }
    // Exactly 18 tone entries — no stray or missing keys.
    expect(Object.keys(tone)).toHaveLength(18);
  });

  it('carries the v8 radius + shadow overrides', () => {
    const rad = extend?.borderRadius as Record<string, string>;
    expect(rad['DEFAULT']).toBe('2px');
    expect(rad['2xl']).toBe('3px');
    const shadow = extend?.boxShadow as Record<string, string>;
    expect(shadow['DEFAULT']).toBe('none');
    expect(shadow['modal']).toBe(boxShadow.modal);
  });

  it('maps display + body font families', () => {
    const fonts = extend?.fontFamily as Record<string, string[]>;
    expect(fonts['display']?.[0]).toBe('Trebuchet MS');
    expect(fonts['body']?.[0]).toBe('Open Sans');
  });
});
