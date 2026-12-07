import { describe, expect, it } from 'vitest';
import {
  ABSENCE_COPY,
  ABSENCE_EMPTY,
  ABSENCE_ERROR,
  ABSENCE_GAP,
  ABSENCE_LOADING,
  ABSENCE_MISSING,
  ABSENCE_NULL,
  ABSENCE_OMITTED,
  ABSENCE_PARTIAL,
  readableAbsence
} from '../../../src/data/absence.js';
import {
  compactFormat,
  formatInspectionNumber,
  formatQuantity,
  formatScalarDelta,
  formatShare
} from '../../../src/data/format.js';
import { inspectionText } from '../../../src/core/labels.js';
import { compileChart, layoutChart } from '../../../src/index.js';
import {
  absenceHatchSpacing,
  CHART_TOKENS,
  dashAbsence,
  dashContext,
  dashGuide,
  dashSeries
} from '../../../src/theme/visual-tokens.js';
import designTokens from '../../../src/theme/design-tokens.json';

const measure = (text: string) => text.length * 6;

describe('absence grammar: copy table, zero vs missing vs non-finite, tokens, and top-list null handling', () => {
  it('exposes one canonical absence copy table with distinct empty vs gap semantics and readable ARIA copy', () => {
    expect(ABSENCE_COPY).toEqual({
      sqlNull: 'NULL',
      missing: '—',
      gap: 'Missing data',
      omitted: 'Omitted (overlaps gap)',
      partial: 'Partial data',
      empty: 'No data',
      loading: 'Loading chart…',
      error: 'Unable to render chart.',
      ariaNull: 'SQL NULL',
      ariaMissing: 'missing',
      ariaEmptySparkline: 'trend, no data'
    });
    // Empty dataset and declared outage gap must never share the same string.
    expect(ABSENCE_EMPTY).not.toBe(ABSENCE_GAP);
    expect(ABSENCE_NULL).not.toBe(ABSENCE_MISSING);
    expect(ABSENCE_OMITTED).not.toBe(ABSENCE_GAP);
    expect(ABSENCE_PARTIAL).toBe('Partial data');
    expect(ABSENCE_LOADING).toBe('Loading chart…');
    expect(ABSENCE_ERROR).toBe('Unable to render chart.');

    expect(readableAbsence('—')).toBe('missing');
    expect(readableAbsence('NULL')).toBe('SQL NULL');
    expect(readableAbsence('0')).toBe('0');
    expect(readableAbsence('0.0 ms')).toBe('0.0 ms');

    expect(
      inspectionText({
        key: 'k',
        sources: [],
        tooltip: {
          title: '12:00',
          rows: [
            { label: 'api', value: '0' },
            { label: 'worker', value: 'NULL' },
            { label: 'cache', value: '—' }
          ]
        }
      })
    ).toBe('12:00; api: 0; worker: SQL NULL; cache: missing');
  });

  it('enforces the zero-value decimal rule and maps all non-finite inputs to em-dash without leaking NaN/Infinity', () => {
    // Standalone zero -> clean "0"
    expect(formatQuantity('0')).toBe('0');
    expect(formatQuantity('-0')).toBe('0');
    expect(formatQuantity('-0.00')).toBe('0');
    expect(formatQuantity('0.000')).toBe('0');
    expect(compactFormat(0)).toBe('0');
    expect(compactFormat(-0)).toBe('0');
    expect(formatInspectionNumber(0)).toBe('0');
    expect(formatScalarDelta('0')).toBe('0');

    // Unit/fixed-decimal zero -> preserves sibling decimals
    expect(formatQuantity('0', { divisor: '1', unit: 'ms', decimals: 1 })).toBe('0.0 ms');
    expect(formatQuantity('-0.0', { divisor: '1', unit: 'ms', decimals: 1 })).toBe('0.0 ms');
    expect(formatQuantity('0', { divisor: '1', unit: 'ms', decimals: 0 })).toBe('0 ms');
    expect(formatShare(0)).toBe('0.0%');
    expect(formatScalarDelta('0', { format: 'percent' })).toBe('0.0%');
    expect(formatScalarDelta('0', { display: { divisor: '1', unit: 'ms', decimals: 1 } })).toBe(
      '0.0 ms'
    );

    // SQL NULL vs missing/non-finite
    expect(formatQuantity(null)).toBe('NULL');
    expect(formatScalarDelta(null)).toBe('—');

    for (const bad of ['NaN', 'nan', 'Infinity', '+Infinity', '-Infinity', 'inf', '-inf']) {
      expect(formatQuantity(bad)).toBe('—');
      expect(formatQuantity(bad, { divisor: '1', unit: 'ms', decimals: 1 })).toBe('—');
      expect(formatScalarDelta(bad)).toBe('—');
      expect(formatScalarDelta(bad, { format: 'percent' })).toBe('—');
      expect(compactFormat(bad)).toBe('—');
    }
    for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(compactFormat(badNum)).toBe('—');
      expect(formatInspectionNumber(badNum)).toBe('—');
      expect(formatShare(badNum)).toBe('—');
    }
  });

  it('renders top-list NULL values as muted em-dash on canvas (never coerced to 0) while preserving zero and SQL NULL tooltip', () => {
    const doc = {
      version: 1 as const,
      data: {
        fields: [
          { name: 'service', data_type: 'string' as const },
          { name: 'latency', data_type: 'number' as const }
        ],
        rows: [
          ['api', '120'],
          ['idle', '0'],
          ['offline', null]
        ]
      },
      spec: {
        visualization: 'top-list' as const,
        encoding: { category: 'service', value: 'latency' }
      },
      options: {
        values: [{ field: 'latency', divisor: '1', unit: 'ms', decimals: 1 }]
      }
    };
    const scene = layoutChart(compileChart(doc), new Set(), 560, 180, measure);
    // Only the positive 'api' row draws a data bar; neither 'idle' (0) nor 'offline' (NULL) fabricates a bar.
    expect(scene.marks.filter((m) => m.kind === 'rect' && m.fill !== 'transparent')).toHaveLength(
      1
    );
    const valueMarks = scene.marks.filter(
      (m): m is Extract<typeof m, { kind: 'text' }> => m.kind === 'text' && m.align === 'end'
    );
    expect(valueMarks.map((m) => [m.text, m.fill])).toEqual([
      ['120.0 ms', 'var(--color-text-primary)'],
      ['0.0 ms', 'var(--color-text-primary)'],
      ['—', 'var(--color-text-secondary)']
    ]);
    // Hover tooltip preserves exact SQL NULL alongside 0.0 ms.
    expect(scene.interactions.map((i) => i.tooltip.rows[0].value)).toEqual([
      '120.0 ms',
      '0.0 ms',
      'NULL'
    ]);
  });

  it('derives all absence paint tokens from text-primary mixes and exposes canonical dash tokens', () => {
    const absence = designTokens.component.absence;
    for (const key of ['gap', 'hatch', 'border', 'partial', 'omitted'] as const) {
      expect(absence[key].value).toContain('{semantic.text.primary}');
      expect(absence[key].css).toBe(`--color-chart-absence-${key}`);
    }
    expect(designTokens.component.gap.fill.value).toBe('{component.absence.gap}');
    expect(designTokens.component.gap.omittedFill.value).toBe('{component.absence.omitted}');
    expect(designTokens.component.gap.border.value).toBe('{component.absence.border}');

    expect(absenceHatchSpacing).toBe(8);
    expect(dashAbsence).toEqual([3, 3]);
    expect(dashContext).toEqual([4, 3]);
    expect(dashSeries).toEqual([5, 4]);
    expect(dashGuide).toEqual([2, 3]);
    expect(CHART_TOKENS.dashAbsence).toEqual([3, 3]);
    expect(CHART_TOKENS.dashContext).toEqual([4, 3]);
    expect(CHART_TOKENS.dashSeries).toEqual([5, 4]);
    expect(CHART_TOKENS.dashGuide).toEqual([2, 3]);
  });
});
