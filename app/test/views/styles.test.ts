import { describe, expect, it } from 'vitest';
import {
  APP_CSS,
  APP_CSS_HREF,
  APP_CSS_PATH,
  CONTRAST_PAIRS,
  PALETTE,
  type ColorToken,
} from '../../src/views/styles.js';

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe('PALETTE / CONTRAST_PAIRS', () => {
  for (const scheme of ['light', 'dark'] as const) {
    for (const pair of CONTRAST_PAIRS) {
      it(`${scheme}: ${pair.text} on ${pair.background} >= ${pair.min}`, () => {
        const colors = PALETTE[scheme];
        expect(ratio(colors[pair.text], colors[pair.background])).toBeGreaterThanOrEqual(pair.min);
      });
    }
  }

  it('every palette value is a 6-digit hex color and both schemes share the same tokens', () => {
    expect(Object.keys(PALETTE.light).sort()).toEqual(Object.keys(PALETTE.dark).sort());
    for (const scheme of [PALETTE.light, PALETTE.dark]) {
      for (const value of Object.values(scheme)) expect(value).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('declares pairs for the key text/background combinations', () => {
    const has = (t: ColorToken, b: ColorToken) =>
      CONTRAST_PAIRS.some((p) => p.text === t && p.background === b);
    expect(has('ink', 'bg')).toBe(true);
    expect(has('accentText', 'surface')).toBe(true);
    expect(has('onGrad', 'gradFrom')).toBe(true);
    expect(has('onGrad', 'gradTo')).toBe(true);
  });
});

describe('APP_CSS', () => {
  it('has no external resources, imports, fonts or urls', () => {
    expect(APP_CSS).not.toMatch(/@import|url\(|@font-face|https?:|\/\//);
  });

  it('has no hex color literals outside the generated variable blocks', () => {
    const withoutVars = APP_CSS.replace(/--[a-z-]+:\s*#[0-9a-f]{6};/g, '');
    expect(withoutVars).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(withoutVars).not.toMatch(/rgba?\(|hsla?\(/);
  });

  it('defines every palette token as a CSS variable for both schemes', () => {
    expect(APP_CSS).toContain('prefers-color-scheme: dark');
    expect(APP_CSS).toContain(`--bg: ${PALETTE.light.bg}`);
    expect(APP_CSS).toContain(`--bg: ${PALETTE.dark.bg}`);
    expect(APP_CSS).toContain(`--on-grad: ${PALETTE.light.onGrad}`);
  });

  it('keeps motion inside prefers-reduced-motion: no-preference and shows focus', () => {
    expect(APP_CSS).toContain('prefers-reduced-motion: no-preference');
    const withoutMotion = APP_CSS.replace(
      /@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*$/,
      '',
    );
    expect(withoutMotion).not.toMatch(/transition|transform:|:hover \{[^}]*translate/);
    expect(APP_CSS).toContain(':focus-visible');
  });

  it('only places translucent backgrounds on decorative rules', () => {
    const rules = [...APP_CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const translucent = rules
      .filter(([, , body]) => /background[^;]*color-mix/.test(body!))
      .map(([, selector]) => selector!.trim());
    expect(translucent.sort()).toEqual(['.brand::after', '.hero-card::after', '.top']);
  });

  it('keeps the page single-column and wraps long text', () => {
    expect(APP_CSS).toContain('overflow-wrap: anywhere');
    expect(APP_CSS).toMatch(/max-width: 56rem/);
    expect(APP_CSS).toMatch(/max-width: 26rem/);
  });
});

describe('APP_CSS_HREF', () => {
  it('is the css path with a content-hash version', () => {
    expect(APP_CSS_PATH).toBe('/assets/app.css');
    expect(APP_CSS_HREF).toMatch(/^\/assets\/app\.css\?v=[0-9a-f]{12}$/);
  });
});
