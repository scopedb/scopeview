import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  auditDesignTokenContrast,
  assertDesignTokenContrast,
  cie76DeltaE,
  contrastRatio,
  formatContrastReport
} from '../../../scripts/check-contrast.mjs';
import designTokens from '../../../src/theme/design-tokens.json';

type Rgb = [number, number, number];

function parseColor(value: string, bg: Rgb): Rgb {
  const trimmed = value.trim();
  if (/^#[\da-f]{6}$/i.test(trimmed)) {
    return [
      Number.parseInt(trimmed.slice(1, 3), 16),
      Number.parseInt(trimmed.slice(3, 5), 16),
      Number.parseInt(trimmed.slice(5, 7), 16)
    ];
  }
  const rgbMatch =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(trimmed);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    const a = rgbMatch[4] === undefined ? 1 : Number(rgbMatch[4]);
    return [
      Math.round(r * a + bg[0] * (1 - a)),
      Math.round(g * a + bg[1] * (1 - a)),
      Math.round(b * a + bg[2] * (1 - a))
    ];
  }
  throw new Error(`Unsupported color literal: ${value}`);
}

function mixSrgb(fg: Rgb, bg: Rgb, ratio: number): Rgb {
  return [
    Math.round(fg[0] * ratio + bg[0] * (1 - ratio)),
    Math.round(fg[1] * ratio + bg[1] * (1 - ratio)),
    Math.round(fg[2] * ratio + bg[2] * (1 - ratio))
  ];
}

const SURFACE: Record<'light' | 'dark', Rgb> = {
  light: parseColor(designTokens.foundation.color.paper.value.light, [255, 255, 255]),
  dark: parseColor(designTokens.foundation.color.paper.value.dark, [0, 0, 0])
};

const INK: Record<'light' | 'dark', Rgb> = {
  light: parseColor(designTokens.foundation.color.ink.value.light, SURFACE.light),
  dark: parseColor(designTokens.foundation.color.ink.value.dark, SURFACE.dark)
};

describe('color roles separation and WCAG 2.1 contrast invariants', () => {
  it('gives semantic-info a dedicated cyan hue distinct from both series-1 blue and series-2 teal in both themes', () => {
    expect(designTokens.semantic.status.info.fill.value).toBe('{foundation.status.info.fill}');
    expect(designTokens.semantic.status.info.line.value).toBe('{foundation.status.info.line}');

    for (const mode of ['light', 'dark'] as const) {
      const bg = SURFACE[mode];
      const infoFill = parseColor(designTokens.foundation.status.info.fill.value[mode], bg);
      const infoLine = parseColor(designTokens.foundation.status.info.line.value[mode], bg);
      const series1Fill = parseColor(designTokens.foundation.palette.blue.fill.value[mode], bg);
      const series1Line = parseColor(designTokens.foundation.palette.blue.line.value[mode], bg);
      const series2Fill = parseColor(designTokens.foundation.palette.teal.fill.value[mode], bg);
      const series2Line = parseColor(designTokens.foundation.palette.teal.line.value[mode], bg);

      // Clearly distinct from both series-1 blue and series-2 teal.
      expect(cie76DeltaE(infoFill, series1Fill)).toBeGreaterThanOrEqual(30);
      expect(cie76DeltaE(infoLine, series1Line)).toBeGreaterThanOrEqual(30);
      expect(cie76DeltaE(infoFill, series2Fill)).toBeGreaterThanOrEqual(25);
      expect(cie76DeltaE(infoLine, series2Line)).toBeGreaterThanOrEqual(25);

      // WCAG 2.1 AA: >= 3:1 for non-text fill marks, >= 4.5:1 for line/text roles.
      expect(contrastRatio(infoFill, bg)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(infoLine, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('merges danger and error into one canonical error role with AA+ text contrast', () => {
    expect('danger' in designTokens.foundation.color).toBe(false);
    expect(designTokens.semantic.text.danger.value).toBe('{semantic.status.error.line}');

    const tokensCss = readFileSync(resolve('src/theme/tokens.css'), 'utf8');
    const headlessCss = readFileSync(resolve('src/theme/headless-tokens.css'), 'utf8');
    expect(tokensCss).toContain('--color-text-danger: var(--color-chart-semantic-error-line);');
    expect(headlessCss).toContain('--color-text-danger: var(--color-chart-semantic-error-line);');

    for (const mode of ['light', 'dark'] as const) {
      const bg = SURFACE[mode];
      const errorFill = parseColor(designTokens.foundation.status.error.fill.value[mode], bg);
      const errorLine = parseColor(designTokens.foundation.status.error.line.value[mode], bg);

      expect(contrastRatio(errorFill, bg)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(errorLine, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('defines dedicated outcome roles (good / bad / neutral) separate from severity error with >= 4.5:1 contrast', () => {
    expect(designTokens.semantic.outcome.good.css).toBe('--color-chart-outcome-good');
    expect(designTokens.semantic.outcome.bad.css).toBe('--color-chart-outcome-bad');
    expect(designTokens.semantic.outcome.neutral.css).toBe('--color-chart-outcome-neutral');
    expect(designTokens.semantic.outcome.neutral.value).toBe('{semantic.text.secondary}');

    const scalarTokensCss = readFileSync(resolve('src/theme/scalar-tokens.css'), 'utf8');
    expect(scalarTokensCss).toContain('--color-chart-outcome-good:');
    expect(scalarTokensCss).toContain('--color-chart-outcome-bad:');
    expect(scalarTokensCss).toContain(
      '--color-chart-outcome-neutral: var(--color-text-secondary);'
    );
    expect(scalarTokensCss).not.toContain('--color-text-danger');

    for (const mode of ['light', 'dark'] as const) {
      const bg = SURFACE[mode];
      const good = parseColor(designTokens.foundation.outcome.good.value[mode], bg);
      const bad = parseColor(designTokens.foundation.outcome.bad.value[mode], bg);
      const neutral = parseColor(designTokens.semantic.text.secondary.value[mode], bg);
      const errorLine = parseColor(designTokens.foundation.status.error.line.value[mode], bg);

      expect(contrastRatio(good, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(bad, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(neutral, bg)).toBeGreaterThanOrEqual(4.5);

      // Outcome bad does not share the exact error severity color value.
      expect(cie76DeltaE(bad, errorLine)).toBeGreaterThan(5);
    }
  });

  it('defaults timeline annotations to a neutral text-primary mix (not warningInk) with >= 4.5:1 contrast', () => {
    const raw = designTokens.component.annotation.color.value;
    expect(raw).not.toContain('warning');
    const mixMatch =
      /^color-mix\(in srgb, \{semantic\.text\.primary\} (\d+)%, \{semantic\.surface\.base\}\)$/.exec(
        raw
      );
    expect(mixMatch).not.toBeNull();
    const ratio = Number(mixMatch![1]) / 100;

    for (const mode of ['light', 'dark'] as const) {
      const bg = SURFACE[mode];
      const mixed = mixSrgb(INK[mode], bg, ratio);
      expect(contrastRatio(mixed, bg)).toBeGreaterThanOrEqual(4.5);
      // Neutral chroma: red/green/blue channels stay tightly balanced.
      const spread = Math.max(...mixed) - Math.min(...mixed);
      expect(spread).toBeLessThanOrEqual(16);
    }
  });

  it('passes the comprehensive light & dark WCAG 2.1 AA contrast CI audit with zero violations', () => {
    const result = auditDesignTokenContrast(designTokens);
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);
    // Covers text on all surfaces, chart labels, outcomes, 8 semantic fill/line roles, and 10 series fill/line slots.
    expect(result.pairs.length).toBeGreaterThanOrEqual(140);
    expect(result.summary.every((row) => row.pass)).toBe(true);
    expect(result.invariants.every((inv) => inv.pass)).toBe(true);

    const report = formatContrastReport(result);
    expect(report).toContain('ScopeView Design Token Contrast Audit (WCAG 2.1 AA)');
    expect(report).toContain('Contrast audit passed');
  });

  it('rejects any token regression that drops below WCAG contrast or collapses hue separation', () => {
    const lowWarning = structuredClone(designTokens);
    lowWarning.foundation.status.warning.fill.value.light = '#f2bd24';
    const warningAudit = auditDesignTokenContrast(lowWarning);
    expect(warningAudit.ok).toBe(false);
    expect(warningAudit.failures.some((line) => line.includes('semantic-warning'))).toBe(true);
    expect(() => assertDesignTokenContrast(lowWarning)).toThrow(/contrast gate failed/i);

    const lowSeries4 = structuredClone(designTokens);
    lowSeries4.foundation.palette.amber.fill.value.light = '#c58f1b';
    const seriesAudit = auditDesignTokenContrast(lowSeries4);
    expect(seriesAudit.ok).toBe(false);
    expect(seriesAudit.failures.some((line) => line.includes('series-4'))).toBe(true);

    const invertedCritical = structuredClone(designTokens);
    invertedCritical.foundation.status.critical.fill.value.dark = '#be5160';
    const criticalAudit = auditDesignTokenContrast(invertedCritical);
    expect(criticalAudit.ok).toBe(false);
    expect(
      criticalAudit.failures.some((line) => line.includes('critical-fill >= error-fill'))
    ).toBe(true);

    const collidingInfo = structuredClone(designTokens);
    collidingInfo.foundation.status.info.fill.value.light = '#418be6';
    const infoAudit = auditDesignTokenContrast(collidingInfo);
    expect(infoAudit.ok).toBe(false);
    expect(infoAudit.failures.some((line) => line.includes('semantic-info vs series-1'))).toBe(
      true
    );
  });
});
