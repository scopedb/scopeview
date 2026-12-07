import { describe, expect, it } from 'vitest';
import {
  compileChart,
  layoutChart,
  SceneHitIndex,
  type ChartAnnotation,
  type ChartDocumentInput,
  type ChartScene,
  type TimeGapInterval
} from '../../../src/index.js';
import { nearestInteraction } from '../../../src/core/hit-test.js';
import { buildSparklineGeometry } from '../../../src/views/scalar-sparkline.js';

const BASE_SEED = Number(process.env.SCOPEVIEW_PROP_SEED ?? '20261207');
const measure = (text: string) => text.length * 6;

/** Deterministic PRNG so any failing randomized case is 100% reproducible by seed. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function intRange(rng: () => number, min: number, max: number) {
  return min + Math.floor(rng() * (max - min + 1));
}

function assertFiniteSceneGeometry(scene: ChartScene, context: string) {
  expect(Number.isFinite(scene.width) && scene.width > 0, `${context}: width`).toBe(true);
  expect(Number.isFinite(scene.height) && scene.height > 0, `${context}: height`).toBe(true);

  for (const mark of scene.marks) {
    if (mark.kind === 'rect') {
      expect(
        Number.isFinite(mark.x) &&
          Number.isFinite(mark.y) &&
          Number.isFinite(mark.width) &&
          Number.isFinite(mark.height),
        `${context}: finite rect`
      ).toBe(true);
      expect(mark.width >= 0 && mark.height >= 0, `${context}: non-negative rect`).toBe(true);
      if (scene.rect) {
        expect(
          mark.x >= scene.rect.x - 1 &&
            mark.x + mark.width <= scene.rect.x + scene.rect.width + 1 &&
            mark.y >= scene.rect.y - 1 &&
            mark.y + mark.height <= scene.rect.y + scene.rect.height + 1,
          `${context}: rect inside plot`
        ).toBe(true);
      }
    } else if (mark.kind === 'circle') {
      expect(
        Number.isFinite(mark.x) && Number.isFinite(mark.y) && Number.isFinite(mark.radius),
        `${context}: finite circle`
      ).toBe(true);
      expect(mark.radius >= 0, `${context}: non-negative radius`).toBe(true);
    } else if (mark.kind === 'path') {
      expect(mark.d.includes('NaN') || mark.d.includes('Infinity'), `${context}: valid path`).toBe(
        false
      );
    } else if (mark.kind === 'text') {
      expect(Number.isFinite(mark.x) && Number.isFinite(mark.y), `${context}: finite text`).toBe(
        true
      );
    }
  }

  for (const interaction of scene.interactions) {
    expect(
      Number.isFinite(interaction.anchor.x) && Number.isFinite(interaction.anchor.y),
      `${context}: finite anchor for ${interaction.key}`
    ).toBe(true);
    expect(
      interaction.anchor.x >= -1 &&
        interaction.anchor.x <= scene.width + 1 &&
        interaction.anchor.y >= -1 &&
        interaction.anchor.y <= scene.height + 1,
      `${context}: anchor within viewport for ${interaction.key}`
    ).toBe(true);
  }
}

describe('property-based layout and hit-test invariants', () => {
  it('enforces disjoint, clipped, hoverable gap bands across randomized unsorted/overlapping point & bucket time series', () => {
    const rng = mulberry32(BASE_SEED + 1);
    const visualizations = ['line', 'area', 'bar'] as const;
    const baseMs = Date.UTC(2026, 11, 7, 0, 0, 0);

    for (let trial = 0; trial < 90; trial++) {
      const ctx = `gap-trial-${trial} (seed=${BASE_SEED + 1})`;
      const viz = visualizations[trial % visualizations.length];
      const bucketMode = rng() > 0.4;
      const bucketIntervals = [60_000, 300_000, 900_000, 1_800_000, 3_600_000];
      const intervalMs = bucketMode
        ? bucketIntervals[intRange(rng, 0, bucketIntervals.length - 1)]
        : 60_000 * intRange(rng, 1, 60);
      const count = intRange(rng, 1, 18);
      const rawStart = baseMs + intRange(rng, 0, 23) * 3_600_000;
      const windowStart = bucketMode ? Math.floor(rawStart / intervalMs) * intervalMs : rawStart;
      const windowEnd = windowStart + count * intervalMs;

      const allNull = trial % 15 === 0;
      const extreme = trial % 11 === 0;
      const rows: (string | null)[][] = [];
      for (let i = 0; i < count; i++) {
        const ts = new Date(windowStart + i * intervalMs).toISOString();
        let val: string | null;
        if (allNull || rng() < 0.15) val = null;
        else if (extreme) val = String((rng() - 0.5) * 1e14);
        else val = String(Math.round((rng() * 100 - (viz === 'bar' ? 20 : 0)) * 10) / 10);
        rows.push([ts, val]);
      }

      // Generate unsorted, overlapping, adjacent, and out-of-window gap intervals.
      const gapCount = intRange(rng, 1, 6);
      const gapIntervals: TimeGapInterval[] = [];
      for (let g = 0; g < gapCount; g++) {
        const rawStart = windowStart + intRange(rng, -2, count + 1) * Math.floor(intervalMs / 2);
        const rawLen = intRange(rng, 1, 5) * Math.floor(intervalMs / 3);
        gapIntervals.push({
          start: rawStart,
          end: rawStart + Math.max(1000, rawLen),
          ...(g % 2 === 0 ? { label: `Gap ${g}` } : {})
        });
      }

      const completeThrough =
        bucketMode && rng() > 0.5
          ? windowStart + intRange(rng, 1, Math.max(1, count - 1)) * intervalMs
          : undefined;

      const doc: ChartDocumentInput = {
        version: 1,
        data: {
          fields: [
            { name: 'ts', data_type: 'timestamp' },
            { name: 'metric', data_type: 'number' }
          ],
          rows
        },
        spec: { visualization: viz, encoding: { x: 'ts', y: ['metric'] } },
        semantics: {
          time: bucketMode
            ? {
                kind: 'buckets',
                field: 'ts',
                intervalMs,
                coverage: 'complete',
                window: { start: windowStart, end: windowEnd },
                ...(completeThrough !== undefined ? { completeThrough } : {}),
                gapIntervals
              }
            : {
                kind: 'points',
                field: 'ts',
                window: { start: windowStart, end: windowEnd },
                gapIntervals
              }
        }
      };

      const width = intRange(rng, 280, 960);
      const height = intRange(rng, 160, 360);
      const scene = layoutChart(compileChart(doc), new Set(), width, height, measure);
      assertFiniteSceneGeometry(scene, ctx);

      const r = scene.rect!;
      const gaps = scene.gaps ?? [];
      for (let i = 0; i < gaps.length; i++) {
        const band = gaps[i];
        expect(band.width > 0, `${ctx}: gap ${i} positive width`).toBe(true);
        expect(
          band.x >= r.x - 1e-6 && band.x + band.width <= r.x + r.width + 1e-6,
          `${ctx}: gap ${i} clipped inside plot`
        ).toBe(true);
        if (i > 0) {
          const prev = gaps[i - 1];
          expect(
            prev.x + prev.width <= band.x + 1e-6,
            `${ctx}: gap bands ${i - 1} and ${i} must never overlap`
          ).toBe(true);
        }
        // Hovering the interior midpoint of any gap band must resolve that exact gap band.
        if (band.width >= 2) {
          const hit = nearestInteraction(scene, {
            x: band.x + band.width / 2,
            y: r.y + r.height / 2
          });
          expect(hit?.key, `${ctx}: midpoint of gap ${band.key} is hoverable`).toBe(band.key);
        }
      }
    }
  });

  it('keeps clustered point annotations hoverable, keyboard-reachable, and non-blocking for data below line headers', () => {
    const rng = mulberry32(BASE_SEED + 2);
    const baseMs = Date.UTC(2026, 11, 7, 0, 0, 0);

    for (let trial = 0; trial < 60; trial++) {
      const ctx = `ann-trial-${trial} (seed=${BASE_SEED + 2})`;
      const count = intRange(rng, 4, 24);
      const rows = Array.from({ length: count }, (_, i) => [
        new Date(baseMs + i * 60_000).toISOString(),
        String(10 + intRange(rng, 0, 90))
      ]);

      // Cluster up to 10 point annotations at the exact same timestamp plus vertical lines & out-of-window entries.
      const clusterTime = baseMs + intRange(rng, 1, count - 2) * 60_000;
      const clusterSize = intRange(rng, 2, 10);
      const annotations: ChartAnnotation[] = [];
      for (let k = 0; k < clusterSize; k++) {
        annotations.push({
          time: clusterTime,
          kind: 'point',
          value: String(10 + (k / Math.max(1, clusterSize - 1)) * 90),
          label: `Spike ${k}`,
          description: `Clustered event ${k}`
        });
      }
      const lineTime = baseMs + Math.floor(count / 2) * 60_000;
      annotations.push({
        time: lineTime,
        kind: 'line',
        label: 'Deploy',
        description: 'Rollout'
      });
      // Out-of-window annotation must be dropped cleanly.
      annotations.push({
        time: baseMs - 3_600_000,
        kind: 'point',
        value: '50',
        label: 'Before window'
      });

      const doc: ChartDocumentInput = {
        version: 1,
        data: {
          fields: [
            { name: 'ts', data_type: 'timestamp' },
            { name: 'value', data_type: 'number' }
          ],
          rows
        },
        spec: { visualization: 'line', encoding: { x: 'ts', y: ['value'] } },
        options: { annotations }
      };

      const scene = layoutChart(
        compileChart(doc),
        new Set(),
        intRange(rng, 360, 900),
        intRange(rng, 220, 360),
        measure
      );
      assertFiniteSceneGeometry(scene, ctx);

      const anns = scene.annotations ?? [];
      // Out-of-window annotation is excluded; all in-window annotations remain.
      expect(anns.length, `${ctx}: in-window annotation count`).toBe(clusterSize + 1);

      const interactionKeys = new Set(scene.interactions.map((item) => item.key));
      for (const ann of anns) {
        // Keyboard accessibility: every in-window annotation must exist in model.interactions.
        expect(
          interactionKeys.has(ann.key),
          `${ctx}: ${ann.key} reachable via keyboard interactions`
        ).toBe(true);

        if (ann.kind === 'point') {
          const hit = nearestInteraction(scene, { x: ann.x, y: ann.y });
          expect(
            hit?.key.startsWith('annotation:'),
            `${ctx}: point ${ann.key} hoverable at (${ann.x.toFixed(1)}, ${ann.y.toFixed(1)})`
          ).toBe(true);
        }
      }

      // Hovering in the lower plot area at the vertical line's x (away from point annotations)
      // must hit the underlying data point, not the vertical line annotation.
      const lineAnn = anns.find((a) => a.kind === 'line')!;
      const r = scene.rect!;
      const probeY = r.y + r.height - 8;
      const blockedByPoint = anns.some(
        (a) => a.kind === 'point' && Math.hypot(lineAnn.x - a.x, probeY - a.y) <= 9
      );
      if (!blockedByPoint) {
        const hit = nearestInteraction(scene, { x: lineAnn.x, y: probeY });
        expect(
          hit?.key.startsWith('time:'),
          `${ctx}: lower plot at line x must hit data point, got ${hit?.key}`
        ).toBe(true);
      }
    }
  });

  it('preserves finite geometry and hit-testability across randomized top-list, pie, treemap, and scatter charts', () => {
    const rng = mulberry32(BASE_SEED + 3);
    const distTypes = ['top-list', 'pie', 'treemap'] as const;

    for (let trial = 0; trial < 60; trial++) {
      const viz = distTypes[trial % distTypes.length];
      const ctx = `dist-${viz}-${trial} (seed=${BASE_SEED + 3})`;
      const count = intRange(rng, viz === 'pie' ? 2 : 1, viz === 'pie' ? 12 : 14);
      const rows: (string | null)[][] = [];
      const rowSparklines: Record<string, (string | null)[]> = {};
      const rowLinks: Record<string, string> = {};

      for (let i = 0; i < count; i++) {
        const name = `item-${i}`;
        const val =
          viz === 'top-list' && i === count - 1 && trial % 4 === 0
            ? null
            : viz === 'top-list' && i === 0 && trial % 5 === 0
              ? '0'
              : String(intRange(rng, 1, 10000));
        rows.push([name, val]);
        if (viz === 'top-list' && rng() > 0.3) {
          const sparkLen = intRange(rng, 0, 8);
          rowSparklines[name] = Array.from({ length: sparkLen }, () =>
            rng() < 0.25 ? null : String(trial % 9 === 0 ? 1e307 * (rng() - 0.5) : rng() * 100)
          );
        }
        if (viz === 'top-list' && rng() > 0.5) {
          rowLinks[name] = `/detail/${i}`;
        }
      }

      const doc: ChartDocumentInput = {
        version: 1,
        data: {
          fields: [
            { name: 'cat', data_type: 'string' },
            { name: 'val', data_type: 'number' }
          ],
          rows
        },
        spec: { visualization: viz, encoding: { category: 'cat', value: 'val' } },
        ...(viz === 'top-list' ? { options: { rowSparklines, rowLinks } } : {})
      };

      const scene = layoutChart(
        compileChart(doc),
        new Set(),
        intRange(rng, 220, 720),
        intRange(rng, 180, 360),
        measure
      );
      assertFiniteSceneGeometry(scene, ctx);

      if (viz === 'top-list') {
        const hitIndex = new SceneHitIndex(scene);
        for (const item of scene.interactions) {
          const hit = hitIndex.hit(item.anchor);
          expect(hit?.key, `${ctx}: top-list row ${item.key} is hit-testable`).toBe(item.key);
        }
      }
    }

    // Randomized scatter plots with single points, identical coordinates, and extreme spans.
    for (let trial = 0; trial < 30; trial++) {
      const ctx = `scatter-${trial} (seed=${BASE_SEED + 3})`;
      const count = intRange(rng, 1, 30);
      const rows = Array.from({ length: count }, (_, i) => [
        String(trial % 6 === 0 ? 42 : (rng() - 0.5) * 1e6),
        String(trial % 6 === 0 ? 42 : (rng() - 0.5) * 1e6),
        `g${i % 4}`
      ]);
      const doc: ChartDocumentInput = {
        version: 1,
        data: {
          fields: [
            { name: 'x', data_type: 'number' },
            { name: 'y', data_type: 'number' },
            { name: 'group', data_type: 'string' }
          ],
          rows
        },
        spec: { visualization: 'scatter', encoding: { x: 'x', y: 'y', color: 'group' } }
      };
      const scene = layoutChart(compileChart(doc), new Set(), 520, 280, measure);
      assertFiniteSceneGeometry(scene, ctx);
      const hitIndex = new SceneHitIndex(scene);
      for (const item of scene.interactions) {
        const hits = hitIndex.pointHits(item.anchor);
        expect(
          hits.some((h) => h.key === item.key),
          `${ctx}: scatter point ${item.key} reachable via pointHits`
        ).toBe(true);
      }
    }

    // Randomized 2D matrix heatmaps (sequential & diverging, missing cells, NULLs, zeros, low samples).
    for (let trial = 0; trial < 40; trial++) {
      const ctx = `heatmap-${trial} (seed=${BASE_SEED + 3})`;
      const cols = intRange(rng, 1, 8);
      const rowsN = intRange(rng, 1, 10);
      const diverging = trial % 2 === 0;
      const rows: (string | null)[][] = [];
      for (let r = 0; r < rowsN; r++) {
        for (let c = 0; c < cols; c++) {
          // Leave some (x, y) pairs completely absent from rows.
          if (rowsN * cols > 2 && rng() < 0.15) continue;
          const val =
            rng() < 0.12
              ? null
              : rng() < 0.1
                ? '0'
                : String(Math.round((trial % 7 === 0 ? 50 : (rng() - 0.5) * 200) * 10) / 10);
          const n = String(intRange(rng, 0, 120));
          rows.push([`col-${c}`, `row-${r}`, val, n]);
        }
      }
      if (!rows.length) rows.push(['col-0', 'row-0', '50', '40']);
      const doc: ChartDocumentInput = {
        version: 1,
        data: {
          fields: [
            { name: 'bracket', data_type: 'string' },
            { name: 'hero', data_type: 'string' },
            { name: 'winrate', data_type: 'number' },
            { name: 'matches', data_type: 'number' }
          ],
          rows
        },
        spec: {
          visualization: 'heatmap',
          encoding: { x: 'bracket', y: 'hero', value: 'winrate', sampleSize: 'matches' }
        },
        options: {
          colorScale: diverging ? 'diverging' : 'sequential',
          ...(diverging ? { midpoint: 0 } : {}),
          lowSampleThreshold: 30,
          labels: trial % 3 === 0 ? 'none' : 'auto'
        }
      };
      const scene = layoutChart(
        compileChart(doc),
        new Set(),
        intRange(rng, 180, 900),
        intRange(rng, 120, 480),
        measure
      );
      assertFiniteSceneGeometry(scene, ctx);
      const hitIndex = new SceneHitIndex(scene);
      for (const item of scene.interactions) {
        const hit = hitIndex.hit(item.anchor);
        expect(hit?.key, `${ctx}: heatmap cell ${item.key} is hit-testable`).toBe(item.key);
      }
    }
  });

  it('keeps scalar sparkline SVG geometry finite and within bounds across 200 randomized inputs', () => {
    const rng = mulberry32(BASE_SEED + 4);
    for (let trial = 0; trial < 200; trial++) {
      const len = intRange(rng, 0, 40);
      const extreme = trial % 10 === 0;
      const flat = trial % 13 === 0;
      const values: (string | null)[] = Array.from({ length: len }, () => {
        if (rng() < 0.25) return null;
        if (flat) return '42';
        if (extreme) return rng() < 0.5 ? '-1e308' : '1e308';
        return String((rng() - 0.5) * 1e6);
      });
      const width = intRange(rng, 40, 160);
      const height = intRange(rng, 16, 48);
      const geo = buildSparklineGeometry(values, width, height);
      const nonNullCount = values.filter((v) => v !== null).length;

      expect(geo.pointCount).toBe(nonNullCount);
      expect(geo.empty).toBe(nonNullCount === 0);
      expect(geo.path.includes('NaN') || geo.path.includes('Infinity')).toBe(false);
      for (const dot of geo.dots) {
        expect(dot.x >= 0 && dot.x <= width && dot.y >= 0 && dot.y <= height).toBe(true);
      }
      for (const match of geo.path.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)) {
        const px = Number(match[1]);
        const py = Number(match[2]);
        expect(Number.isFinite(px) && px >= 0 && px <= width).toBe(true);
        expect(Number.isFinite(py) && py >= 0 && py <= height).toBe(true);
      }
    }
  });
});
