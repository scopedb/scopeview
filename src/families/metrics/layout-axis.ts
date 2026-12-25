import { localScope } from './identity.js';
import { layoutDataLabels, type DataLabel } from '../../core/labels.js';
import { sparseTicks } from '../../core/axes.js';
import type { InspectionRow, Position, SceneInteraction, SceneMark } from '../../core/scene.js';
import {
  ABSENCE_GAP,
  ABSENCE_MISSING,
  ABSENCE_NULL,
  ABSENCE_OMITTED,
  ABSENCE_PARTIAL
} from '../../data/absence.js';
import { compactFormat } from '../../data/compact-format.js';
import { zoneLabel } from '../../data/date-time.js';
import { formatShare } from '../../data/number-format.js';
import type { ResultRow } from '../../data/result.js';
import { parseResultTimestamp } from '../../data/time.js';
import { formatMetricQuantity as formatQuantity } from './quantity.js';
import {
  areaFillOpacity as tokenAreaFillOpacity,
  areaInnerStrokeWidth as tokenAreaInnerStrokeWidth,
  areaStackedOpacity as tokenAreaStackedOpacity,
  dataPointRadius as tokenDataPointRadius,
  lineWidth as tokenLineWidth,
  reportAxisTicks as tokenReportAxisTicks
} from '../../theme/visual-tokens.js';
import type { FoldedAxisDatum } from './compile.js';
import {
  type ChartColumn,
  type ChartSourceRow,
  chartColumn,
  chartColumnLabel,
  chartValue
} from './dataset.js';
import { add, frame, layoutContext, type MetricLayout, yTicks } from './layout-common.js';
import { compileAxisChartModel, type TimeSample } from './model.js';
import { groupSeriesName } from './prepared.js';
import { linear, type NumericAxis, type ResolvedValueAxis, resolveValueAxis } from './scale.js';
import type { SeriesInfo } from './series.js';
import { resolveField } from './spec.js';
import {
  formatTemporalTick,
  temporalAxisCaption,
  temporalStep,
  temporalTicks
} from './temporal-axis.js';
import { baselineDelta, timeTooltipHeader } from './tooltip.js';

const transparent = 'none';
const point = (value: number) => Math.round(value * 1000) / 1000 + 0;
const xy = (x: number, y: number) => `${point(x)},${point(y)}`;
const categoryPaintIndex = new WeakMap<SeriesInfo, Map<string, SeriesInfo>>();
function color(series: SeriesInfo, position: string | number, line = false) {
  let paint: SeriesInfo = series;
  if (series.categories) {
    let index = categoryPaintIndex.get(series);
    if (!index) {
      index = new Map(series.categories.map((item) => [item.name, item]));
      categoryPaintIndex.set(series, index);
    }
    paint = index.get(groupSeriesName(position)) ?? series;
  }
  return (line ? paint.lineColor : paint.color) ?? paint.color;
}
const THRESHOLD_TONES: Record<string, string> = {
  danger: 'var(--color-chart-semantic-error-line)',
  warning: 'var(--color-chart-semantic-warning-line)',
  success: 'var(--color-chart-semantic-success-line)',
  info: 'var(--color-chart-semantic-info-line)'
};
const ruleDash = [4, 3] as const;
const mixed = (paint: string, percent: number) =>
  `color-mix(in srgb, ${paint} ${percent}%, transparent)`;
/** Fixed 0–100 share ruler (±100 when negative stacks exist). */
function percentAxis(negative: boolean, count: number, locale?: string): NumericAxis {
  const half = count < 5 ? [0, 50, 100] : [0, 25, 50, 75, 100];
  const ticks = negative
    ? [
        ...half
          .slice(1)
          .map((t) => -t)
          .reverse(),
        ...half
      ]
    : half;
  return {
    domain: [negative ? -100 : 0, 100],
    ticks,
    labels: ticks.map((t) => compactFormat(t, locale))
  };
}
function linePath(points: readonly Position[]) {
  let d = '';
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    d += `${i ? 'L' : 'M'}${point(p.x)},${point(p.y)}`;
  }
  return d;
}

export const layoutAxis: MetricLayout = (compiled, hidden, width, height, measure, axes) => {
  const { dataset, config } = compiled;
  const { mapping, displayType } = config;
  if (mapping.kind !== 'axis') throw new TypeError('An axis layout requires an axis mapping.');
  const labels: DataLabel[] = [];
  const { model, finish, visible, showLabels, full, miniature, report, compact } = layoutContext(
    compiled,
    hidden,
    width,
    height,
    measure,
    axes
  );
  const semantic = compiled.axisModel ?? compileAxisChartModel(dataset, mapping);
  const temporal = semantic.kind === 'time-series';
  const bucket = temporal && semantic.sampling === 'buckets' ? semantic : null;
  const declaredGaps = temporal && semantic.gapIntervals?.length ? semantic.gapIntervals : [];
  const sampleInGap = (time: number) =>
    bucket
      ? declaredGaps.some((g) => time < g.end && time + bucket.intervalMs > g.start)
      : declaredGaps.some((g) => time >= g.start && time < g.end);
  const crossesGap = (start: number, end: number) =>
    declaredGaps.some((g) => g.start < end && g.end > start);
  if (temporal)
    model.time = {
      domain: semantic.window ?? semantic.domain,
      window: semantic.window,
      ...(bucket ? { intervalMs: bucket.intervalMs, coverage: bucket.coverage } : {})
    };
  const xColumn = chartColumn(dataset, mapping.x)!;
  const positions: (number | string)[] = temporal
    ? semantic.positions.map(Number)
    : [
        ...new Set(
          dataset.rows
            .map((row) => chartValue(row, xColumn))
            .filter((v) => v !== null)
            .map(String)
        )
      ];
  const positionsByValue = new Map(positions.map((p, i) => [p, i]));
  const rows = semantic.rows.filter((row) => !hidden.has(row.series));
  type Datum = (typeof rows)[number];
  const grouped = new Map<string, Map<number | string, Datum>>();
  for (const row of rows) {
    let values = grouped.get(row.series);
    if (!values) {
      values = new Map();
      grouped.set(row.series, values);
    }
    values.set(row.x instanceof Date ? +row.x : row.x, row);
  }
  const options = compiled.document.options;
  const markOf = (series: SeriesInfo) => options?.seriesMarks?.[series.name] ?? displayType;
  const y2Names = new Set(mapping.y2?.map((id) => chartColumnLabel(dataset, id)));
  const onY2 = (series: SeriesInfo) => y2Names.has(series.name);
  const percent = config.stack === 'percent' && displayType !== 'line';
  const stacked =
    percent ||
    (displayType === 'bar'
      ? config.stack !== false
      : displayType === 'area' && mapping.y.length === 1 && config.stack !== false);
  const stacks = (series: SeriesInfo) => stacked && markOf(series) === displayType;
  if (displayType === 'line' || displayType === 'area') model.emphasis = 'series';
  const sumsByAxis = [0, 1].map(() =>
    [0, 1].map(() => new Array<number>(positions.length).fill(0))
  );
  const stackedAt = new Set<number>();
  const inGap = (position: number | string) =>
    declaredGaps.length > 0 && sampleInGap(Number(position));
  // Percent stacks divide by the visible same-sign total at each position.
  const totals = [0, 1].map(() => new Array<number>(positions.length).fill(0));
  if (percent)
    for (const series of visible)
      if (stacks(series))
        for (const [position, row] of grouped.get(series.name) ?? [])
          if (!inGap(position))
            totals[row.y >= 0 ? 0 : 1][positionsByValue.get(position)!] += Math.abs(row.y);
  const extents: number[] = [],
    extents2: number[] = [];
  const seriesData = visible.map((series) => {
    const values = grouped.get(series.name);
    const axis = onY2(series) ? 1 : 0,
      stacking = stacks(series);
    const pts: {
      row: Datum;
      base: number;
      top: number;
      position: number | string;
      index: number;
      share?: number;
    }[] = [];
    if (values) {
      let ordered = true;
      let prevIdx = -1;
      for (const [position, row] of values) {
        if (inGap(position)) continue;
        const index = positionsByValue.get(position)!;
        if (index < prevIdx) ordered = false;
        prevIdx = index;
        const sign = row.y >= 0 ? 0 : 1;
        const share =
          percent && stacking ? Math.abs(row.y) / (totals[sign][index] || 1) : undefined;
        const value = share === undefined ? row.y : (sign ? -100 : 100) * share;
        const sums = sumsByAxis[axis][sign];
        const base = stacking ? sums[index] : 0;
        const top = base + value;
        if (!Number.isFinite(top))
          throw new Error('The stack total exceeds finite number precision.');
        if (stacking) {
          sums[index] = top;
          stackedAt.add(index);
        }
        pts.push({ row, base, top, position, index, ...(share === undefined ? {} : { share }) });
        const target = axis ? extents2 : extents;
        target.push(top);
        if (stacking) target.push(base);
      }
      if (!ordered) pts.sort((a, b) => a.index - b.index);
    }
    return { series, points: pts };
  });
  // Bands and comparison baselines read their own columns at each plotted position.
  const rowsAt = new Map<number | string, ChartSourceRow[]>();
  const readingAt = (index: number, column: ChartColumn) => {
    for (const row of rowsAt.get(positions[index]) ?? []) {
      const value = chartValue(row, column);
      if (typeof value === 'number') return { value, raw: row.source[column.columnIndex]! };
    }
    return null;
  };
  const runs = (defined: (index: number) => boolean) => {
    const out: number[][] = [];
    let run: number[] = [];
    positions.forEach((position, index) => {
      const ok = defined(index) && !inGap(position);
      const previous = run.at(-1);
      if (
        run.length &&
        (!ok || (declaredGaps.length && crossesGap(Number(positions[previous!]), Number(position))))
      ) {
        out.push(run);
        run = [];
      }
      if (ok) run.push(index);
    });
    if (run.length) out.push(run);
    return out;
  };
  const locale = options?.locale;
  const timeZone = options?.timeZone;
  const quantity = (raw: string | null, id: string) =>
    formatQuantity(raw, compiled.displays.get(id), locale);
  const bands = (mapping.bands ?? []).flatMap((band) => {
    const owner =
      band.series === undefined ? undefined : visible.find((s) => s.name === band.series);
    if (band.series !== undefined && !owner) return [];
    const low = chartColumn(dataset, band.low)!,
      high = chartColumn(dataset, band.high)!;
    return [{ ...band, low, high, owner, fill: owner?.color ?? 'var(--color-chart-series-1)' }];
  });
  const compares = (options?.compare ?? []).flatMap((item) => {
    const series = visible.find(
      (s) => s.name === chartColumnLabel(dataset, resolveField(dataset, item.field)!)
    );
    const column = chartColumn(dataset, resolveField(dataset, item.baseline)!)!;
    return series ? [{ series, column, label: item.label ?? column.label }] : [];
  });
  if (bands.length || compares.length) {
    for (const row of dataset.rows) {
      const value = chartValue(row, xColumn);
      if (value === null) continue;
      const key = value instanceof Date ? +value : String(value);
      const list = rowsAt.get(key);
      if (list) list.push(row);
      else rowsAt.set(key, [row]);
    }
    if (!percent)
      for (let index = 0; index < positions.length; index++) {
        if (inGap(positions[index])) continue;
        for (const band of bands) {
          const targetExtents = band.owner && onY2(band.owner) ? extents2 : extents;
          for (const column of [band.low, band.high]) {
            const reading = readingAt(index, column);
            if (reading) targetExtents.push(reading.value);
          }
        }
        for (const item of compares) {
          const reading = readingAt(index, item.column);
          if (reading) (onY2(item.series) ? extents2 : extents).push(reading.value);
        }
      }
  }
  if (!percent)
    for (const t of options?.thresholds ?? [])
      extents.push(Number(t.value), ...(t.to === undefined ? [] : [Number(t.to)]));
  const emptyGapOnly = extents.length === 0 && declaredGaps.length > 0;
  const tickCount = height < 240 ? 3 : 5;
  const primaryY = mapping.y.filter((id) => !mapping.y2?.includes(id));
  const sharedUnitFamily = (ids: readonly string[]) => {
    const families = new Set(ids.map((id) => compiled.displays.get(id)?.unitFamily));
    return families.size === 1 ? families.values().next().value : undefined;
  };
  const primaryUnitFamily = sharedUnitFamily(primaryY);
  const y2UnitFamily = mapping.y2 ? sharedUnitFamily(mapping.y2) : undefined;
  const yOpts = options?.yAxis;
  const hasCustomYAxis =
    !percent &&
    (yOpts?.scale !== undefined ||
      yOpts?.min !== undefined ||
      yOpts?.max !== undefined ||
      yOpts?.softMax !== undefined ||
      primaryUnitFamily !== undefined);
  const primaryZero =
    displayType !== 'line' || visible.some((s) => !onY2(s) && markOf(s) !== 'line');
  const yAxis: ResolvedValueAxis = emptyGapOnly
    ? {
        domain: [0, 1],
        ticks: [],
        labels: [],
        scale: 'linear',
        project: (v, rng) => linear([0, 1], rng)(v)
      }
    : percent
      ? (() => {
          const p = percentAxis(
            extents.some((value) => value < 0),
            tickCount,
            locale
          );
          return { ...p, scale: 'linear' as const, project: (v, rng) => linear(p.domain, rng)(v) };
        })()
      : resolveValueAxis(extents, tickCount, {
          scale: yOpts?.scale,
          ...(yOpts?.min === undefined ? {} : { min: Number(yOpts.min) }),
          ...(yOpts?.max === undefined ? {} : { max: Number(yOpts.max) }),
          ...(yOpts?.softMax === undefined ? {} : { softMax: Number(yOpts.softMax) }),
          zero: yOpts?.scale === 'log' ? false : primaryZero,
          locale,
          ...(primaryUnitFamily === undefined ? {} : { unitFamily: primaryUnitFamily })
        });
  const y2Axis: ResolvedValueAxis | null = y2Names.size
    ? resolveValueAxis(extents2, tickCount, {
        zero: visible.some((s) => onY2(s) && markOf(s) !== 'line'),
        locale,
        ...(y2UnitFamily === undefined ? {} : { unitFamily: y2UnitFamily })
      })
    : null;
  const unitSuffix = (axis: NumericAxis, ids: readonly string[]) => {
    if (sharedUnitFamily(ids)) return;
    const units = new Set(ids.map((id) => compiled.displays.get(id)?.unit));
    const unit = units.size === 1 ? units.values().next().value : undefined;
    if (unit && axis.labels.length) axis.labels[axis.labels.length - 1] += ` ${unit}`;
  };
  if (percent && (report || full) && yAxis.labels.length)
    yAxis.labels[yAxis.labels.length - 1] += '%';
  else if (report && !hasCustomYAxis) unitSuffix(yAxis, primaryY);
  else if (report && !primaryUnitFamily) unitSuffix(yAxis, primaryY);
  if (report && y2Axis) unitSuffix(y2Axis, mapping.y2!);
  const r = frame(
    width,
    height,
    yAxis,
    full,
    measure,
    0,
    miniature,
    full || (report && !compact && temporal),
    compact
  );
  if (y2Axis && !miniature)
    r.width = Math.max(
      1,
      r.width - Math.min(width * 0.25, Math.max(0, ...y2Axis.labels.map(measure))) - 8
    );
  model.rect = r;
  model.clipRect = r;
  const y = (value: number) => yAxis.project(value, [r.y + r.height, r.y]);
  const y2 = y2Axis ? (value: number) => y2Axis.project(value, [r.y + r.height, r.y]) : y;
  const scaleOf = (series: SeriesInfo) => (onY2(series) ? y2 : y);
  /** Reference geometry beneath data, emphasis rules above it and unclipped readings. */
  const underlay: SceneMark[] = [],
    overlay: SceneMark[] = [],
    extraLabels: SceneMark[] = [];
  const domain = temporal
    ? ([
        (semantic.window ?? semantic.domain).start,
        (semantic.window ?? semantic.domain).end
      ] as const)
    : ([0, Math.max(0, positions.length - 1)] as const);
  // Reserve the same horizontal edge space across line, area and bar styles.
  const edge = bucket || miniature || compact ? 0 : Math.min(28, r.width / 4);
  // Subtract epoch milliseconds before scaling so large offsets do not shift shared bucket edges.
  const origin = temporal ? domain[0] : 0;
  const scaleX = linear(
    [domain[0] - origin, domain[1] - origin],
    [r.x + edge, r.x + r.width - edge]
  );
  const x = (p: number | string) =>
    scaleX(temporal ? Number(p) - origin : positionsByValue.get(p)!);
  const bucketEdges = (p: number | string) =>
    [
      x(Math.max(Number(p), domain[0])),
      x(Math.min(Number(p) + bucket!.intervalMs, domain[1]))
    ] as const;
  if (bucket?.completeThrough !== undefined && bucket.completeThrough < domain[1]) {
    const left = x(
      Math.max(
        domain[0],
        Math.floor(bucket.completeThrough / bucket.intervalMs) * bucket.intervalMs
      )
    );
    model.partial = { x: left, y: r.y, width: r.x + r.width - left, height: r.height };
  }
  if (declaredGaps.length && domain[0] < domain[1]) {
    const clippedGaps = declaredGaps
      .map((item) => ({
        start: Math.max(item.start, domain[0]),
        end: Math.min(item.end, domain[1]),
        label: item.label?.length ? item.label : ABSENCE_GAP
      }))
      .filter((item) => item.start < item.end);
    const gapBands: NonNullable<typeof model.gaps> = [];
    const addBand = (
      start: number,
      end: number,
      label: string,
      omitted = false,
      contextStart = start,
      contextEnd = end
    ) => {
      if (start >= end) return;
      const left = x(start);
      const right = x(end);
      if (right <= left) return;
      const key = `${omitted ? 'gap-omitted' : 'gap'}:${start}:${end}`;
      const band = {
        key,
        x: left,
        y: r.y,
        width: right - left,
        height: r.height,
        start,
        end,
        label,
        ...(omitted ? { omitted: true } : {})
      };
      gapBands.push(band);
      model.interactionByKey.set(key, {
        key,
        sources: [],
        anchor: { x: left + (right - left) / 2, y: r.y + r.height / 2 },
        points: [],
        band: { x: left, width: right - left },
        time: { start, end },
        tooltip: {
          title: label,
          context: timeTooltipHeader(xColumn.label, contextStart, contextEnd, timeZone).title,
          rows: []
        }
      });
    };
    const pending: {
      start: number;
      end: number;
      label: string;
      omitted: boolean;
      contextStart: number;
      contextEnd: number;
    }[] = [];
    for (const g of clippedGaps) {
      pending.push({
        start: g.start,
        end: g.end,
        label: g.label,
        omitted: false,
        contextStart: g.start,
        contextEnd: g.end
      });
    }
    if (bucket && clippedGaps.length) {
      // Derive omitted overhangs from actual bucket spans rather than assuming UTC epoch alignment.
      const bucketStarts = new Set<number>();
      for (const row of semantic.rows) bucketStarts.add(+row.x);
      for (const p of bucketStarts) {
        if (!clippedGaps.some((g) => p < g.end && p + bucket.intervalMs > g.start)) continue;
        const bStart = Math.max(p, domain[0]);
        const bEnd = Math.min(p + bucket.intervalMs, domain[1]);
        if (bStart >= bEnd) continue;
        // Subtract all declared gaps overlapping this bucket so omitted zones never shadow gap labels.
        let cursor = bStart;
        for (const g of clippedGaps) {
          if (g.end <= cursor) continue;
          if (g.start >= bEnd) break;
          if (g.start > cursor) {
            pending.push({
              start: cursor,
              end: g.start,
              label: ABSENCE_OMITTED,
              omitted: true,
              contextStart: bStart,
              contextEnd: bEnd
            });
          }
          cursor = Math.max(cursor, Math.min(g.end, bEnd));
        }
        if (cursor < bEnd) {
          pending.push({
            start: cursor,
            end: bEnd,
            label: ABSENCE_OMITTED,
            omitted: true,
            contextStart: bStart,
            contextEnd: bEnd
          });
        }
      }
    }
    pending.sort((a, b) => a.start - b.start || a.end - b.end);
    for (const item of pending)
      addBand(item.start, item.end, item.label, item.omitted, item.contextStart, item.contextEnd);
    if (gapBands.length) model.gaps = gapBands;
  }
  const rawAnnotations = temporal ? compiled.document.options?.annotations : undefined;
  const annotationInteractions: SceneInteraction[] = [];
  if (rawAnnotations?.length) {
    const projected: NonNullable<typeof model.annotations> = [];
    for (let i = 0; i < rawAnnotations.length; i++) {
      const item = rawAnnotations[i];
      const parse = (value: string | number) =>
        typeof value === 'number' ? value : (parseResultTimestamp(value) ?? undefined);
      const time = parse(item.time);
      const until = item.endTime === undefined ? undefined : parse(item.endTime);
      if (time === undefined || time > domain[1] || (until ?? time) < domain[0]) continue;
      const ax = x(Math.max(time, domain[0]));
      const kind = until === undefined ? (item.kind ?? 'line') : 'line';
      const ay =
        kind === 'point' && item.value !== undefined
          ? Math.max(r.y + 4, Math.min(r.y + r.height - 4, y(Number(item.value))))
          : r.y + 8;
      const colorPaint = item.color ?? 'var(--color-chart-annotation)';
      const key = `annotation:${i}`;
      const label = item.label ?? '';
      projected.push({
        key,
        x: ax,
        y: ay,
        kind,
        time,
        label,
        ...(item.description === undefined ? {} : { description: item.description }),
        color: colorPaint
      });
      const header = timeTooltipHeader(xColumn.label, time, until, timeZone);
      let range: Pick<SceneInteraction, 'band' | 'interval'> = {};
      if (until !== undefined) {
        const right = x(Math.min(until, domain[1]));
        underlay.push({
          kind: 'rect',
          x: ax,
          y: r.y,
          width: right - ax,
          height: r.height,
          fill: mixed(colorPaint, 12)
        });
        if (until <= domain[1])
          underlay.push({
            kind: 'path',
            d: `M${xy(right, r.y)}L${xy(right, r.y + r.height)}`,
            fill: transparent,
            stroke: colorPaint,
            strokeWidth: 1,
            dash: ruleDash
          });
        range = {
          band: { x: ax, width: right - ax },
          interval: {
            x: ax,
            y: r.y,
            width: right - ax,
            height: r.height,
            startClipped: time < domain[0],
            endClipped: until > domain[1]
          }
        };
      }
      const interaction: SceneInteraction = {
        key,
        identityScope: localScope(compiled),
        sources: [],
        anchor: { x: ax, y: ay },
        points: [],
        ...range,
        time: { start: time, ...(until === undefined ? {} : { end: until }) },
        tooltip: {
          title: label || header.title,
          context: label ? header.title : header.context,
          color: colorPaint,
          rows: item.description ? [{ label: 'Note', value: item.description }] : []
        }
      };
      model.interactionByKey.set(key, interaction);
      annotationInteractions.push(interaction);
    }
    if (projected.length) {
      projected.sort((a, b) => a.x - b.x);
      model.annotations = projected;
    }
  }
  const centerX = (p: number | string) => {
    if (!bucket) return x(p);
    const [left, right] = bucketEdges(p);
    return (left + right) / 2;
  };
  const centers = positions.map(centerX);
  let gap = r.width;
  if (centers.length >= 2) {
    gap = Infinity;
    for (let i = 1; i < centers.length; i++) {
      const diff = centers[i] - centers[i - 1];
      if (diff < gap) gap = diff;
    }
  }
  const columnWidth = Math.min(48, gap * 0.72);
  const columnAt = (p: number | string) => {
    const edges = bucket ? bucketEdges(p) : null;
    return {
      center: centerX(p),
      width: edges ? Math.max(0, edges[1] - edges[0]) * 0.72 : columnWidth
    };
  };
  // Stacked bars share one slot per value axis; other bars sit side by side.
  const barKey = (series: SeriesInfo) =>
    stacks(series) ? `stack:${onY2(series) ? 1 : 0}` : `series:${series.name}`;
  const barSlots = [...new Set(visible.filter((series) => markOf(series) === 'bar').map(barKey))];
  const uniform = visible.every((series) => markOf(series) === displayType && !onY2(series));
  model.hitMode = displayType === 'bar' ? 'bar' : 'axis';
  model.baseline =
    yAxis.scale === 'log' ? r.y + r.height : Math.max(r.y, Math.min(r.y + r.height, y(0)));
  model.yTicks = yTicks(yAxis, y);
  if (temporal) {
    const { start, end } = semantic.window ?? semantic.domain;
    const span = end - start;
    const ticks =
      start === end
        ? [start]
        : temporalTicks(start, end, temporalStep(span, Math.max(2, Math.min(8, r.width / 100))), {
            ...(timeZone === undefined ? {} : { timeZone }),
            ...(bucket
              ? {
                  bucketIntervalMs: bucket.intervalMs,
                  alignBuckets: displayType === 'bar'
                }
              : {})
          });
    const differentOffsets = timeZone
      ? zoneLabel(start, timeZone) !== zoneLabel(end, timeZone)
      : new Date(start).getTimezoneOffset() !== new Date(end).getTimezoneOffset();
    model.xTicks = ticks.map((value) => ({
      position: x(value),
      label:
        formatTemporalTick(new Date(value), span, timeZone) +
        (differentOffsets ? ` ${zoneLabel(value, timeZone)}` : '')
    }));
    if (full || (report && !compact))
      model.xTitle = temporalAxisCaption(full ? xColumn.label : '', start, end, timeZone);
  } else {
    model.xTicks = positions.map((p) => ({ position: x(p), label: String(p) }));
    if (full) model.xTitle = xColumn.label;
  }
  if (full) model.yTitle = primaryY.map((id) => chartColumnLabel(dataset, id)).join(', ');

  const atPosition = positions.map(
    () =>
      [] as {
        row: Datum;
        point: SceneInteraction['points'][number];
        mark: string;
        share?: number;
      }[]
  );
  const barsAtPosition = positions.map(() => [] as NonNullable<SceneInteraction['bars']>);
  const samplesAtPosition = new Map<number, TimeSample[]>();
  const nullTimes = new Map<string, number[]>();
  if (temporal)
    for (const sample of semantic.samples) {
      const samples = samplesAtPosition.get(sample.time) ?? [];
      samples.push(sample);
      samplesAtPosition.set(sample.time, samples);
      if (!bucket && sample.state === 'null') {
        const times = nullTimes.get(sample.series) ?? [];
        times.push(sample.time);
        nullTimes.set(sample.series, times);
      }
    }
  const stackedIndices =
    temporal && !bucket && displayType === 'area' && stackedAt.size
      ? [...stackedAt].sort((a, b) => a - b)
      : undefined;
  const hasBetween = (sorted: readonly number[] | undefined, low: number, high: number) => {
    if (!sorted?.length) return false;
    let lo = 0,
      hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sorted[mid] <= low) lo = mid + 1;
      else hi = mid;
    }
    return lo < sorted.length && sorted[lo] < high;
  };
  seriesData.forEach(({ series, points }, seriesIndex) => {
    const mark = markOf(series),
      stacking = stacks(series),
      ys = scaleOf(series),
      slot = mark === 'bar' ? barSlots.indexOf(barKey(series)) : -1;
    const nulls = nullTimes.get(series.name)?.sort((a, b) => a - b);
    let segment: { x: number; y: number; base: number; color: string }[] = [];
    let previousIndex = -2;
    let previousTime: number | null = null;
    const flush = () => {
      if (!segment.length) return;
      const stroke = series.lineColor ?? series.color;
      const topPath = mark === 'line' || mark === 'area' ? linePath(segment) : '';
      if (mark === 'area') {
        let d = topPath;
        for (let i = segment.length - 1; i >= 0; i--) d += `L${xy(segment[i].x, segment[i].base)}`;
        d += 'Z';
        model.marks.push({
          kind: 'path',
          d,
          fill: series.color,
          opacity: stacking ? tokenAreaStackedOpacity : tokenAreaFillOpacity,
          series: series.name
        });
      }
      if (mark === 'line' || mark === 'area')
        model.marks.push({
          kind: 'path',
          d: topPath,
          fill: transparent,
          stroke,
          strokeWidth:
            mark === 'area' && stacking && seriesIndex < seriesData.length - 1
              ? tokenAreaInnerStrokeWidth
              : tokenLineWidth,
          series: series.name,
          dashed: mark === 'line' && series.lineType === 'dashed'
        });
      // Continuous paths carry the series; only isolated or category-colored samples need dots.
      if (segment.length === 1 || series.categories) {
        for (const p of segment)
          model.marks.push({
            kind: 'circle',
            x: p.x,
            y: p.y,
            radius: tokenDataPointRadius,
            fill: p.color,
            series: series.name
          });
      }
      segment = [];
    };
    for (const p of points) {
      const currentTime = temporal ? Number(p.position) : null;
      if (
        (previousIndex >= 0 &&
          p.index !== previousIndex + 1 &&
          (!temporal ||
            !!bucket ||
            hasBetween(nulls, previousTime!, currentTime!) ||
            (stacking && hasBetween(stackedIndices, previousIndex, p.index)))) ||
        (declaredGaps.length &&
          previousTime !== null &&
          currentTime !== null &&
          crossesGap(previousTime, currentTime))
      )
        flush();
      previousIndex = p.index;
      previousTime = currentTime;
      const fill = color(series, p.position, mark === 'line');
      const column = columnAt(p.position),
        barWidth = column.width / Math.max(1, barSlots.length);
      const center =
        (bucket || displayType === 'bar' || mark === 'bar' ? column.center : x(p.position)) +
        (slot >= 0 ? -column.width / 2 + barWidth * (slot + 0.5) : 0);
      const top = ys(p.top),
        base =
          yAxis.scale === 'log' && !onY2(series) && p.base <= 0 ? ys(yAxis.domain[0]) : ys(p.base);
      atPosition[p.index].push({
        row: p.row,
        mark,
        ...(p.share === undefined ? {} : { share: p.share }),
        point: {
          x: center,
          y: top,
          color: fill,
          series: series.name,
          ...(mark === 'area' && stacking ? { baseY: base } : {})
        }
      });
      if (mark === 'bar') {
        // A real zero retains an inspection target but has no fabricated painted height.
        if (p.row.y !== 0) {
          const height = Math.max(1, Math.abs(base - top));
          barsAtPosition[p.index].push({
            x: center - barWidth / 2,
            y: p.row.y > 0 ? base - height : base,
            width: barWidth,
            height,
            color: fill,
            series: series.name
          });
          model.marks.push({
            kind: 'rect',
            key: `${temporal ? 'time' : 'category'}:${p.position}`,
            x: center - barWidth / 2,
            y: p.row.y > 0 ? base - height : base,
            width: barWidth,
            height,
            fill
          });
        }
      } else segment.push({ x: center, y: top, base, color: fill });
      if (showLabels && mark === 'bar' && !stacking && gap >= 36) {
        const metric = dataset.columns.find((c) => c.label === p.row.metric)!;
        const text = formatQuantity(
          p.row.source[metric.columnIndex],
          compiled.displays.get(metric.id),
          locale
        );
        labels.push({
          text,
          x: center - measure(text) / 2,
          y: top + (p.row.y < 0 ? 9 : -9),
          priority: Math.abs(p.row.y)
        });
      }
    }
    flush();
    if (showLabels && mark === 'line' && points.at(-1)?.index === positions.length - 1) {
      const last = points.at(-1)!;
      const metric = dataset.columns.find((c) => c.label === last.row.metric)!;
      labels.push({
        text: formatQuantity(
          last.row.source[metric.columnIndex],
          compiled.displays.get(metric.id),
          locale
        ),
        x: centerX(last.position) + 8,
        y: ys(last.top),
        series: series.name,
        priority: last.top
      });
    }
  });
  const visibleNames = hidden.size ? new Set(visible.map((s) => s.name)) : null;
  for (let index = 0; index < positions.length; index++) {
    const position = positions[index],
      values = atPosition[index];
    if (declaredGaps.length && sampleInGap(Number(position))) continue;
    const samples = temporal ? (samplesAtPosition.get(position as number) ?? []) : [];
    const returned = visibleNames
      ? samples.filter((sample) => visibleNames.has(sample.series))
      : samples;
    if (!values.length && !returned.length) continue;
    const key = `${temporal ? 'time' : 'category'}:${position}`;
    const start = bucket
      ? Math.max(Number(position), bucket.window?.start ?? -Infinity)
      : Number(position);
    const end = bucket
      ? Math.min(Number(position) + bucket.intervalMs, bucket.window?.end ?? Infinity)
      : undefined;
    const partial = bucket?.completeThrough !== undefined && end! > bucket.completeThrough;
    // A folded residual reading keeps every original source row.
    const rawSources: ResultRow[] = returned.length
      ? returned.map((sample) => sample.source)
      : values.flatMap((v) => (v.row as FoldedAxisDatum).foldedSources ?? [v.row.source]);
    const sources = rawSources.length === 1 ? rawSources : [...new Set(rawSources)];
    let readingHeader: { title: string; context: string } | undefined;
    const header = () => {
      if (readingHeader) return readingHeader;
      readingHeader = temporal
        ? timeTooltipHeader(xColumn.label, start, end, timeZone)
        : { title: String(position), context: xColumn.label };
      if (temporal) {
        const timestamps = [
          ...new Set(sources.map((row) => row[xColumn.columnIndex]).filter((raw) => raw !== null))
        ];
        if (timestamps.length) readingHeader.context += ` · ${timestamps.join(' · ')}`;
      }
      return readingHeader;
    };
    add(
      model,
      {
        key,
        sources,
        get axisLabel() {
          return header().title;
        },
        ...(temporal
          ? {
              time: {
                start,
                ...(end === undefined ? {} : { end }),
                ...(partial ? { partial: true } : {})
              }
            }
          : {}),
        anchor: {
          x: bucket || displayType === 'bar' ? centerX(position) : x(position),
          y: Math.min(
            ...values.map((v) => v.point.y),
            displayType === 'bar' || !values.length
              ? Math.max(r.y, Math.min(r.y + r.height, y(0)))
              : Infinity
          )
        },
        points: values.flatMap((v) => (v.mark === 'bar' ? [] : [v.point])),
        ...(bucket && displayType !== 'bar'
          ? {
              band: {
                x: bucketEdges(position)[0],
                width: bucketEdges(position)[1] - bucketEdges(position)[0]
              }
            }
          : {}),
        ...(displayType === 'bar'
          ? {
              bars: barsAtPosition[index],
              band: bucket
                ? {
                    x: bucketEdges(position)[0],
                    width: bucketEdges(position)[1] - bucketEdges(position)[0]
                  }
                : {
                    x: columnAt(position).center - columnAt(position).width / 2,
                    width: columnAt(position).width
                  }
            }
          : {})
      },
      () => ({
        ...header(),
        ...(temporal && displayType !== 'bar' && !partial
          ? { presentation: 'sample' as const }
          : {}),
        ...(partial ? { context: `${header().context} · ${ABSENCE_PARTIAL}` } : {}),
        rows: [
          ...visible.flatMap((series): InspectionRow[] => {
            const v = values.find((v) => v.row.series === series.name),
              sample = returned.find((s) => s.series === series.name);
            const column = v && dataset.columns.find((c) => c.label === v.row.metric)!;
            const raw = column ? v.row.source[column.columnIndex] : null;
            const reading: InspectionRow = {
              label: series.name,
              format: 'number',
              value: column
                ? quantity(raw, column.id) +
                  (v.share === undefined ? '' : ` (${formatShare(v.share, undefined, locale)})`)
                : sample
                  ? ABSENCE_NULL
                  : ABSENCE_MISSING,
              color: v?.point.color ?? color(series, position, markOf(series) === 'line')
            };
            return [
              reading,
              ...compares.flatMap((item) => {
                if (item.series !== series) return [];
                const rowAt = rowsAt.get(position)?.[0];
                if (!rowAt) return [];
                const base = rowAt.source[item.column.columnIndex];
                const format = (text: string | null) => quantity(text, item.column.id);
                const delta =
                  raw !== null && base !== null
                    ? baselineDelta(Number(raw), Number(base), format, locale)
                    : '';
                return [
                  {
                    label: item.label,
                    format: 'number' as const,
                    value: delta ? `${format(base)} ${delta}` : format(base),
                    color: series.lineColor ?? series.color
                  }
                ];
              })
            ];
          }),
          ...bands.flatMap((band) => {
            const low = readingAt(index, band.low),
              high = readingAt(index, band.high);
            return low && high
              ? [
                  {
                    label: band.label ?? `${band.low.label}–${band.high.label}`,
                    format: 'number' as const,
                    value: `${quantity(low.raw, band.low.id)} – ${quantity(high.raw, band.high.id)}`,
                    color: band.fill
                  }
                ]
              : [];
          })
        ],
        ...(displayType === 'bar' &&
        stacked &&
        uniform &&
        visible.length > 1 &&
        values.length === visible.length &&
        new Set(mapping.y.map((id) => JSON.stringify(compiled.displays.get(id)))).size === 1
          ? {
              summary: {
                label: 'Total',
                format: 'number' as const,
                value: (() => {
                  const raw = values.map((v) => {
                    const column = dataset.columns.find((c) => c.label === v.row.metric)!;
                    return v.row.source[column.columnIndex]!;
                  });
                  const sum = raw.every((v) => /^[+-]?\d+$/.test(v))
                    ? String(raw.reduce((sum, v) => sum + BigInt(v), 0n))
                    : String(values.reduce((sum, v) => sum + v.row.y, 0));
                  return formatQuantity(sum, compiled.displays.get(mapping.y[0]), locale);
                })()
              }
            }
          : {})
      })
    );
    if (
      showLabels &&
      displayType === 'bar' &&
      stacked &&
      gap >= 36 &&
      values.every((v) => v.row.y >= 0)
    ) {
      const interaction = model.interactionByKey.get(key)!;
      const text =
        interaction.tooltip.summary?.value ??
        (visible.length === 1 && values.length === 1
          ? interaction.tooltip.rows[0].value
          : undefined);
      if (text)
        labels.push({
          text,
          x: interaction.anchor.x - measure(text) / 2,
          y: Math.min(...values.map((v) => v.point.y)) - 9,
          priority: Math.max(...values.map((v) => v.row.y))
        });
    }
  }
  if (annotationInteractions.length) {
    model.interactions.push(...annotationInteractions);
    model.interactions.sort((a, b) => a.anchor.x - b.anchor.x);
  }
  const px = (index: number) =>
    bucket || displayType === 'bar' ? centers[index] : x(positions[index]);
  for (const band of bands) {
    const ys = band.owner ? scaleOf(band.owner) : y;
    for (const run of runs((i) => !!readingAt(i, band.low) && !!readingAt(i, band.high))) {
      if (run.length < 2) continue;
      let d = linePath(run.map((i) => ({ x: px(i), y: ys(readingAt(i, band.high)!.value) })));
      for (let k = run.length - 1; k >= 0; k--)
        d += `L${xy(px(run[k]), ys(readingAt(run[k], band.low)!.value))}`;
      underlay.push({
        kind: 'path',
        d: `${d}Z`,
        fill: band.fill,
        opacity: 0.16,
        ...(band.owner ? { series: band.owner.name } : {})
      });
    }
  }
  if (!percent)
    for (const item of compares) {
      const ys = scaleOf(item.series),
        stroke = item.series.lineColor ?? item.series.color;
      for (const run of runs((i) => !!readingAt(i, item.column))) {
        const pts = run.map((i) => ({ x: px(i), y: ys(readingAt(i, item.column)!.value) }));
        overlay.push(
          pts.length === 1
            ? {
                ...pts[0],
                kind: 'circle',
                radius: tokenDataPointRadius,
                fill: stroke,
                opacity: 0.65
              }
            : {
                kind: 'path',
                d: linePath(pts),
                fill: transparent,
                stroke,
                strokeWidth: 1.5,
                dash: [4, 4],
                opacity: 0.65,
                series: item.series.name
              }
        );
      }
    }
  for (const t of options?.thresholds ?? []) {
    const paint = THRESHOLD_TONES[t.tone ?? 'neutral'] ?? 'var(--color-chart-annotation)';
    const at = y(Number(t.value));
    if (t.to !== undefined) {
      const top = y(Number(t.to));
      underlay.push({
        kind: 'rect',
        x: r.x,
        y: top,
        width: r.width,
        height: at - top,
        fill: mixed(paint, 10)
      });
    }
    overlay.push({
      kind: 'path',
      d: `M${xy(r.x, at)}L${xy(r.x + r.width, at)}`,
      fill: transparent,
      stroke: paint,
      strokeWidth: 1.25,
      dash: ruleDash
    });
    if (t.label && !miniature && at >= r.y && at <= r.y + r.height)
      extraLabels.push({
        kind: 'text',
        x: r.x + r.width - 4,
        y: Math.max(r.y + 6, at - 7),
        text: t.label,
        fill: t.tone && t.tone !== 'neutral' ? paint : 'var(--color-text-secondary)',
        align: 'end'
      });
  }
  if (y2Axis && !miniature) {
    const ticks = y2Axis.ticks.map((value, i) => ({
      position: y2(value),
      label: y2Axis.labels[i]
    }));
    for (const tick of report ? sparseTicks(ticks, compact ? 2 : tokenReportAxisTicks) : ticks)
      extraLabels.push({
        kind: 'text',
        x: r.x + r.width + 8,
        y: tick.position,
        text: tick.label,
        fill: 'var(--color-chart-label, var(--color-text-tertiary))',
        align: 'start'
      });
  }
  if (underlay.length || overlay.length) model.marks = [...underlay, ...model.marks, ...overlay];
  if (showLabels)
    model.labels = layoutDataLabels(
      labels,
      { x: 4, y: 4, width: width - 8, height: height - 8 },
      measure
    );
  const scene = finish(model);
  if (extraLabels.length) scene.labels = [...(scene.labels ?? []), ...extraLabels];
  return scene;
};
