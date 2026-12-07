import { layoutContext, frame, yTicks, add, type MetricLayout } from './layout-common.js';
import type { Position, SceneInteraction } from '../../core/scene.js';
import { compileAxisChartModel, type TimeSample } from './model.js';
import {
  ABSENCE_GAP,
  ABSENCE_MISSING,
  ABSENCE_NULL,
  ABSENCE_OMITTED,
  ABSENCE_PARTIAL
} from '../../data/absence.js';
import { formatQuantity } from '../../data/semantics.js';
import { parseResultTimestamp } from '../../data/time.js';
import { timeTooltipHeader } from './tooltip.js';
import { zoneLabel } from '../../data/date-time.js';
import { linear, numericAxis } from './scale.js';
import { chartColumn, chartColumnLabel, chartValue } from './dataset.js';
import {
  formatTemporalTick,
  temporalAxisCaption,
  temporalStep,
  temporalTicks
} from './temporal-axis.js';
import { groupSeriesName } from './prepared.js';
import type { SeriesInfo } from './series.js';
import {
  areaFillOpacity as tokenAreaFillOpacity,
  areaInnerStrokeWidth as tokenAreaInnerStrokeWidth,
  areaStackedOpacity as tokenAreaStackedOpacity,
  dataPointRadius as tokenDataPointRadius,
  lineWidth as tokenLineWidth
} from '../../theme/visual-tokens.js';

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
  const { model, finish, visible, labels, showLabels, full, miniature, report, compact } =
    layoutContext(compiled, hidden, width, height, measure, axes);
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
  const stacked =
    displayType === 'bar'
      ? config.stack !== false
      : displayType === 'area' && mapping.y.length === 1 && config.stack !== false;
  if (displayType === 'line' || displayType === 'area') model.emphasis = 'series';
  const positive = new Array<number>(positions.length).fill(0),
    negative = new Array<number>(positions.length).fill(0);
  const extents: number[] = [];
  const seriesData = visible.map((series) => {
    const values = grouped.get(series.name);
    const pts: {
      row: Datum;
      base: number;
      top: number;
      position: number | string;
      index: number;
    }[] = [];
    if (values) {
      let ordered = true;
      let prevIdx = -1;
      for (const [position, row] of values) {
        if (declaredGaps.length && sampleInGap(Number(position))) continue;
        const index = positionsByValue.get(position)!;
        if (index < prevIdx) ordered = false;
        prevIdx = index;
        const sums = row.y >= 0 ? positive : negative;
        const base = stacked ? sums[index] : 0;
        const top = base + row.y;
        if (!Number.isFinite(top))
          throw new Error('The stack total exceeds finite number precision.');
        if (stacked) sums[index] = top;
        pts.push({ row, base, top, position, index });
        extents.push(top);
        if (stacked) extents.push(base);
      }
      if (!ordered) pts.sort((a, b) => a.index - b.index);
    }
    return { series, points: pts };
  });
  const locale = compiled.document.options?.locale;
  const emptyGapOnly = extents.length === 0 && declaredGaps.length > 0;
  const yAxis = emptyGapOnly
    ? { domain: [0, 1] as [number, number], ticks: [] as number[], labels: [] as string[] }
    : numericAxis(extents, height < 240 ? 3 : 5, displayType !== 'line', locale);
  if (report && yAxis.labels.length) {
    const units = new Set(mapping.y.map((id) => compiled.displays.get(id)?.unit));
    const unit = units.size === 1 ? units.values().next().value : undefined;
    if (unit) yAxis.labels[yAxis.labels.length - 1] += ` ${unit}`;
  }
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
  model.rect = r;
  model.clipRect = r;
  const y = linear(yAxis.domain, [r.y + r.height, r.y]);
  const domain = temporal
    ? ([
        (semantic.window ?? semantic.domain).start,
        (semantic.window ?? semantic.domain).end
      ] as const)
    : ([0, Math.max(0, positions.length - 1)] as const);
  // Reserve the same horizontal edge space across line, area and bar styles.
  const edge = bucket || miniature || compact ? 0 : Math.min(28, r.width / 4);
  const scaleX = linear(domain, [r.x + edge, r.x + r.width - edge]);
  const x = (p: number | string) => scaleX(temporal ? Number(p) : positionsByValue.get(p)!);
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
          context: timeTooltipHeader(xColumn.label, contextStart, contextEnd).title,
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
      const time =
        typeof item.time === 'number' ? item.time : (parseResultTimestamp(item.time) ?? undefined);
      if (time === undefined || time < domain[0] || time > domain[1]) continue;
      const ax = x(time);
      const kind = item.kind ?? 'line';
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
      const header = timeTooltipHeader(xColumn.label, time);
      const interaction: SceneInteraction = {
        key,
        sources: [],
        anchor: { x: ax, y: ay },
        points: [],
        time: { start: time },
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
  const groupedBars = displayType === 'bar' && !stacked;
  model.hitMode = displayType === 'bar' ? 'bar' : 'axis';
  model.baseline = Math.max(r.y, Math.min(r.y + r.height, y(0)));
  model.yTicks = yTicks(yAxis, y);
  if (temporal) {
    const { start, end } = semantic.window ?? semantic.domain;
    const span = end - start;
    const ticks =
      start === end
        ? [start]
        : temporalTicks(start, end, temporalStep(span, Math.max(2, Math.min(8, r.width / 100))));
    const differentOffsets =
      new Date(start).getTimezoneOffset() !== new Date(end).getTimezoneOffset();
    model.xTicks = ticks.map((value) => ({
      position: x(value),
      label:
        formatTemporalTick(new Date(value), span) + (differentOffsets ? ` ${zoneLabel(value)}` : '')
    }));
    if (full || (report && !compact))
      model.xTitle = temporalAxisCaption(full ? xColumn.label : '', start, end);
  } else {
    model.xTicks = positions.map((p) => ({ position: x(p), label: String(p) }));
    if (full) model.xTitle = xColumn.label;
  }
  if (full) model.yTitle = mapping.y.map((id) => chartColumnLabel(dataset, id)).join(', ');

  const atPosition = positions.map(
    () => [] as { row: Datum; point: SceneInteraction['points'][number] }[]
  );
  const barsAtPosition = positions.map(() => [] as NonNullable<SceneInteraction['bars']>);
  const samplesAtPosition = new Map<number, TimeSample[]>();
  if (temporal)
    for (const sample of semantic.samples) {
      const samples = samplesAtPosition.get(sample.time) ?? [];
      samples.push(sample);
      samplesAtPosition.set(sample.time, samples);
    }
  seriesData.forEach(({ series, points }, seriesIndex) => {
    let segment: { x: number; y: number; base: number; color: string }[] = [];
    let previousIndex = -2;
    let previousTime: number | null = null;
    const flush = () => {
      if (!segment.length) return;
      const stroke = series.lineColor ?? series.color;
      const topPath = displayType === 'line' || displayType === 'area' ? linePath(segment) : '';
      if (displayType === 'area') {
        let d = topPath;
        for (let i = segment.length - 1; i >= 0; i--) d += `L${xy(segment[i].x, segment[i].base)}`;
        d += 'Z';
        model.marks.push({
          kind: 'path',
          d,
          fill: series.color,
          opacity: stacked ? tokenAreaStackedOpacity : tokenAreaFillOpacity,
          series: series.name
        });
      }
      if (displayType === 'line' || displayType === 'area')
        model.marks.push({
          kind: 'path',
          d: topPath,
          fill: transparent,
          stroke,
          strokeWidth:
            displayType === 'area' && stacked && seriesIndex < seriesData.length - 1
              ? tokenAreaInnerStrokeWidth
              : tokenLineWidth,
          series: series.name,
          dashed: displayType === 'line' && series.lineType === 'dashed'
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
        p.index !== previousIndex + 1 ||
        (declaredGaps.length &&
          previousTime !== null &&
          currentTime !== null &&
          crossesGap(previousTime, currentTime))
      )
        flush();
      previousIndex = p.index;
      previousTime = currentTime;
      const fill = color(series, p.position, displayType === 'line');
      const column = columnAt(p.position),
        barWidth = column.width / (groupedBars ? Math.max(1, visible.length) : 1);
      const center =
        (bucket || displayType === 'bar' ? column.center : x(p.position)) +
        (groupedBars ? -column.width / 2 + barWidth * (seriesIndex + 0.5) : 0);
      const top = y(p.top),
        base = y(p.base);
      atPosition[p.index].push({
        row: p.row,
        point: {
          x: center,
          y: top,
          color: fill,
          series: series.name,
          ...(displayType === 'area' && stacked ? { baseY: base } : {})
        }
      });
      if (displayType === 'bar') {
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
      if (showLabels && displayType === 'bar' && !stacked && gap >= 36) {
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
    if (showLabels && displayType === 'line' && points.at(-1)?.index === positions.length - 1) {
      const last = points.at(-1)!;
      const metric = dataset.columns.find((c) => c.label === last.row.metric)!;
      labels.push({
        text: formatQuantity(
          last.row.source[metric.columnIndex],
          compiled.displays.get(metric.id),
          locale
        ),
        x: centerX(last.position) + 8,
        y: y(last.top),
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
    const rawSources = returned.length ? returned : values;
    let sources: (string | null)[][];
    if (rawSources.length === 1) {
      sources = [returned.length ? returned[0].source : values[0].row.source];
    } else {
      const seenSources = new Set<(string | null)[]>();
      for (let i = 0; i < rawSources.length; i++)
        seenSources.add(returned.length ? returned[i].source : values[i].row.source);
      sources = [...seenSources];
    }
    let readingHeader: { title: string; context: string } | undefined;
    const header = () => {
      if (readingHeader) return readingHeader;
      readingHeader = temporal
        ? timeTooltipHeader(xColumn.label, start, end)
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
        points: displayType === 'bar' ? [] : values.map((v) => v.point),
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
        rows: visible.map((series) => {
          const v = values.find((v) => v.row.series === series.name),
            sample = returned.find((s) => s.series === series.name);
          return {
            label: series.name,
            format: 'number',
            value: (() => {
              if (!v) return sample ? ABSENCE_NULL : ABSENCE_MISSING;
              const column = dataset.columns.find((c) => c.label === v.row.metric)!;
              return formatQuantity(
                v.row.source[column.columnIndex],
                compiled.displays.get(column.id),
                locale
              );
            })(),
            color: v?.point.color ?? color(series, position, displayType === 'line')
          };
        }),
        ...(displayType === 'bar' &&
        stacked &&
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
  return finish(model);
};
