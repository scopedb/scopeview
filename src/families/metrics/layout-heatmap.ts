import { localScope } from './identity.js';
import { add, layoutContext, type MetricLayout } from './layout-common.js';
import { chartColumn, chartValue } from './dataset.js';
import { groupSeriesName } from './prepared.js';
import { extent } from './scale.js';
import { fitLabel } from '../../core/labels.js';
import type { InspectionRow, PlotRect } from '../../core/scene.js';
import { compactFormat, formatInspectionNumber } from '../../data/compact-format.js';
import { formatMetricQuantity as formatQuantity } from './quantity.js';
import type { ResultRow } from '../../data/result.js';
import { labelSize as tokenLabelSize } from '../../theme/visual-tokens.js';

const SEQ_STOPS = [
  'var(--color-chart-heatmap-seq-low)',
  'var(--color-chart-heatmap-seq-mid)',
  'var(--color-chart-heatmap-seq-high)'
] as const;

const DIV_STOPS = [
  'var(--color-chart-heatmap-div-low)',
  'var(--color-chart-heatmap-div-low-mid)',
  'var(--color-chart-heatmap-div-mid)',
  'var(--color-chart-heatmap-div-high-mid)',
  'var(--color-chart-heatmap-div-high)'
] as const;

const MISSING_FILL = 'var(--color-chart-heatmap-missing-fill)';
const MISSING_BORDER = 'var(--color-chart-heatmap-missing-border)';
const LOW_SAMPLE_SWATCH_FILL =
  'color-mix(in srgb, var(--color-text-primary) 18%, var(--color-surface))';

interface HeatmapEntry {
  value: number | null;
  raw: string | null;
  sampleSize: number | null;
  rawSampleSize: string | null;
  source: ResultRow;
}

function colorMix(a: string, b: string, t: number): string {
  const p = Math.round(Math.max(0, Math.min(1, t)) * 100);
  if (p <= 0) return a;
  if (p >= 100) return b;
  return `color-mix(in srgb, ${b} ${p}%, ${a})`;
}

function safeUnitRatio(value: number, start: number, end: number): number {
  const unit = Math.max(Math.abs(start), Math.abs(end), Math.abs(value)) || 1;
  const lower = start / unit;
  const span = end / unit - lower;
  if (span === 0 || !Number.isFinite(span)) return 0.5;
  return Math.max(0, Math.min(1, (value / unit - lower) / span));
}

function sequentialColor(value: number, min: number, max: number): string {
  const t = min === max ? 0.5 : safeUnitRatio(value, min, max);
  return t <= 0.5
    ? colorMix(SEQ_STOPS[0], SEQ_STOPS[1], t * 2)
    : colorMix(SEQ_STOPS[1], SEQ_STOPS[2], (t - 0.5) * 2);
}

function divergingColor(value: number, midpoint: number, halfSpan: number): string {
  if (halfSpan === 0 || !Number.isFinite(halfSpan)) return DIV_STOPS[2];
  const unit = Math.max(Math.abs(midpoint), Math.abs(halfSpan), Math.abs(value)) || 1;
  const s = Math.max(-1, Math.min(1, (value / unit - midpoint / unit) / (halfSpan / unit)));
  if (s <= -0.5) return colorMix(DIV_STOPS[0], DIV_STOPS[1], (s + 1) * 2);
  if (s <= 0) return colorMix(DIV_STOPS[1], DIV_STOPS[2], (s + 0.5) * 2);
  if (s <= 0.5) return colorMix(DIV_STOPS[2], DIV_STOPS[3], s * 2);
  return colorMix(DIV_STOPS[3], DIV_STOPS[4], (s - 0.5) * 2);
}

export const layoutHeatmap: MetricLayout = (
  compiled,
  hidden,
  width,
  height,
  measure,
  axes = 'full'
) => {
  const { model, miniature } = layoutContext(compiled, hidden, width, height, measure, axes);
  const { dataset, config } = compiled;
  if (config.mapping.kind !== 'heatmap') return model;

  const xCol = chartColumn(dataset, config.mapping.x)!;
  const yCol = chartColumn(dataset, config.mapping.y)!;
  const valueCol = chartColumn(dataset, config.mapping.value)!;
  const sampleCol = config.mapping.sampleSize
    ? chartColumn(dataset, config.mapping.sampleSize)
    : undefined;

  const options = compiled.document.options;
  const locale = options?.locale;
  const valueDisplay = compiled.displays.get(config.mapping.value);
  const sampleDisplay = config.mapping.sampleSize
    ? compiled.displays.get(config.mapping.sampleSize)
    : undefined;
  const scaleMode =
    options?.colorScale ?? (options?.midpoint !== undefined ? 'diverging' : 'sequential');
  const lowSampleThreshold = options?.lowSampleThreshold;
  const showCellLabels = !miniature && options?.labels !== 'none';

  const xKeys: string[] = [];
  const xLabels = new Map<string, string>();
  const yKeys: string[] = [];
  const yLabels = new Map<string, string>();
  const cells = new Map<string, HeatmapEntry>();
  const numericValues: number[] = [];

  for (const row of dataset.rows) {
    const rawX = row.source[xCol.columnIndex];
    const rawY = row.source[yCol.columnIndex];
    const xKey = groupSeriesName(rawX);
    const yKey = groupSeriesName(rawY);
    if (!xLabels.has(xKey)) {
      xKeys.push(xKey);
      xLabels.set(xKey, rawX === null ? 'NULL' : rawX);
    }
    if (!yLabels.has(yKey)) {
      yKeys.push(yKey);
      yLabels.set(yKey, rawY === null ? 'NULL' : rawY);
    }
    const val = chartValue(row, valueCol);
    const numVal = typeof val === 'number' ? val : null;
    if (numVal !== null) numericValues.push(numVal);
    const sampleVal = sampleCol ? chartValue(row, sampleCol) : null;
    cells.set(`${yKey}\0${xKey}`, {
      value: numVal,
      raw: row.source[valueCol.columnIndex],
      sampleSize: typeof sampleVal === 'number' ? sampleVal : null,
      rawSampleSize: sampleCol ? row.source[sampleCol.columnIndex] : null,
      source: row.source
    });
  }

  if (!xKeys.length || !yKeys.length) return model;

  const bounds: PlotRect = {
    x: 8,
    y: 8,
    width: Math.max(1, width - 16),
    height: Math.max(1, height - 16)
  };
  model.rect = bounds;
  model.emphasis = 'matrix';

  const hasData = numericValues.length > 0;
  const [dataMin, dataMax] = hasData ? extent(numericValues) : [0, 1];
  const midpoint =
    scaleMode === 'diverging'
      ? (options?.midpoint ?? (dataMin < 0 && dataMax > 0 ? 0 : dataMin + (dataMax - dataMin) / 2))
      : 0;
  const halfSpan = (() => {
    if (scaleMode !== 'diverging' || !hasData) return 0;
    const unit = Math.max(Math.abs(dataMin), Math.abs(dataMax), Math.abs(midpoint)) || 1;
    return (
      Math.max(
        Math.abs(dataMax / unit - midpoint / unit),
        Math.abs(midpoint / unit - dataMin / unit)
      ) * unit
    );
  })();

  const cellColor = (value: number) =>
    scaleMode === 'diverging'
      ? divergingColor(value, midpoint, halfSpan)
      : sequentialColor(value, dataMin, dataMax);

  const baseSize = measure.fontSize ?? tokenLabelSize;
  const showChrome = !miniature && bounds.width >= 60 && bounds.height >= 40;
  const maxYWidth = showChrome ? Math.max(0, ...yKeys.map((key) => measure(yLabels.get(key)!))) : 0;
  const leftWidth = showChrome
    ? Math.min(Math.max(44, bounds.width * 0.28), Math.min(148, maxYWidth + 14))
    : 0;
  const topHeight = showChrome ? Math.ceil(baseSize * 1.4) + 10 : 0;
  const legendNeeded = Math.ceil(baseSize * 1.2) + 28;
  const showLegend = showChrome && bounds.height >= topHeight + legendNeeded + 40;
  const bottomHeight = showLegend ? legendNeeded : 0;

  const gridX = bounds.x + leftWidth;
  const gridY = bounds.y + topHeight;
  const gridW = Math.max(1, bounds.width - leftWidth);
  const gridH = Math.max(1, bounds.height - topHeight - bottomHeight);
  const slotW = gridW / xKeys.length;
  const slotH = gridH / yKeys.length;
  const gap = slotW >= 14 && slotH >= 14 ? 2 : slotW >= 6 && slotH >= 6 ? 1 : 0;
  const radius = slotW >= 12 && slotH >= 12 ? 2 : 0;

  const formattedThreshold =
    lowSampleThreshold !== undefined
      ? formatQuantity(String(lowSampleThreshold), undefined, locale)
      : undefined;

  let hasMissing = false;
  let hasLowSample = false;

  for (let r = 0; r < yKeys.length; r++) {
    const yKey = yKeys[r];
    const yLabel = yLabels.get(yKey)!;
    const slotY = gridY + r * slotH;
    const cellY = slotY + gap / 2;
    const cellH = Math.max(1, slotH - gap);

    for (let c = 0; c < xKeys.length; c++) {
      const xKey = xKeys[c];
      const xLabel = xLabels.get(xKey)!;
      const slotX = gridX + c * slotW;
      const cellX = slotX + gap / 2;
      const cellW = Math.max(1, slotW - gap);
      const cellId = `cell:${r}:${c}`;
      const entry = cells.get(`${yKey}\0${xKey}`);
      const isMissing = !entry || entry.value === null;
      const isLowSample =
        !isMissing &&
        lowSampleThreshold !== undefined &&
        entry.sampleSize !== null &&
        entry.sampleSize < lowSampleThreshold;

      if (isMissing) hasMissing = true;
      if (isLowSample) hasLowSample = true;

      const fill = isMissing ? MISSING_FILL : cellColor(entry.value!);

      model.marks.push({
        kind: 'rect',
        x: cellX,
        y: cellY,
        width: cellW,
        height: cellH,
        fill,
        ...(isMissing
          ? { stroke: MISSING_BORDER, strokeWidth: 1.25, dash: [4, 3] }
          : isLowSample
            ? { hatch: true }
            : {}),
        ...(radius > 0 ? { radius } : {}),
        key: cellId
      });

      if (isMissing) {
        if (showChrome && cellW >= 16 && cellH >= baseSize + 4) {
          model.marks.push({
            kind: 'text',
            x: cellX + cellW / 2,
            y: cellY + cellH / 2,
            text: '\u2014',
            align: 'center',
            fontSize: baseSize,
            fill: 'var(--color-text-tertiary)',
            key: cellId
          });
        }
      } else if (showCellLabels && cellW >= 24 && cellH >= baseSize + 6) {
        const text = formatQuantity(entry.raw, valueDisplay, locale);
        let labelFont = baseSize;
        const baseWidth = measure(text) * 1.06;
        if (baseWidth > cellW - 8 && baseSize > 10) {
          const compactFont = 10;
          if (measure(text) * (compactFont / baseSize) * 1.06 <= cellW - 6) labelFont = compactFont;
          else labelFont = 0;
        } else if (baseWidth > cellW - 8) {
          labelFont = 0;
        }
        if (labelFont > 0) {
          model.marks.push({
            kind: 'text',
            x: cellX + cellW / 2,
            y: cellY + cellH / 2,
            text,
            align: 'center',
            fontSize: labelFont,
            fontWeight: 600,
            fill: 'var(--color-text-primary)',
            contrastAgainst: fill,
            key: cellId
          });
        }
      }

      const hitRect: PlotRect = { x: slotX, y: slotY, width: slotW, height: slotH };
      const crosshair = showChrome
        ? {
            row: {
              x: bounds.x,
              y: slotY,
              width: Math.max(0, leftWidth - 4),
              height: slotH
            },
            col: {
              x: slotX,
              y: bounds.y,
              width: slotW,
              height: Math.max(0, topHeight - 4)
            }
          }
        : undefined;

      add(
        model,
        {
          key: cellId,
          identityScope: localScope(compiled),
          sources: entry ? [entry.source] : [],
          anchor: { x: cellX + cellW / 2, y: cellY + cellH / 2 },
          points: [],
          hitRect,
          ...(crosshair ? { crosshair } : {})
        },
        () => {
          const rows: InspectionRow[] = [];
          if (isMissing) {
            rows.push({
              label: valueCol.label,
              value: entry ? 'NULL' : 'No data',
              ...(entry ? { format: 'code' as const } : {})
            });
          } else {
            rows.push({
              label: valueCol.label,
              value: formatQuantity(entry.raw, valueDisplay, locale),
              color: fill,
              format: 'number'
            });
          }
          let formattedSample: string | undefined;
          if (sampleCol && entry) {
            formattedSample = formatQuantity(entry.rawSampleSize, sampleDisplay, locale);
            rows.push({
              label: sampleCol.label,
              value: formattedSample,
              ...(entry.sampleSize !== null ? { format: 'number' as const } : {})
            });
          }
          if (isLowSample && formattedSample && formattedThreshold) {
            rows.push({
              label: 'Status',
              value: `Partial data (n = ${formattedSample} < ${formattedThreshold})`,
              tone: 'warning'
            });
          }
          return {
            title: `${yLabel} · ${xLabel}`,
            context: isMissing
              ? entry
                ? 'Missing value'
                : 'No data'
              : `${yCol.label} × ${xCol.label}`,
            rows
          };
        }
      );
    }
  }

  if (showChrome) {
    let prevRowCenter = -Infinity;
    for (let r = 0; r < yKeys.length; r++) {
      const cy = gridY + r * slotH + slotH / 2;
      if (cy - prevRowCenter < baseSize + 2) continue;
      const fitted = fitLabel(yLabels.get(yKeys[r])!, leftWidth - 10, measure);
      if (!fitted) continue;
      prevRowCenter = cy;
      model.marks.push({
        kind: 'text',
        x: gridX - 8,
        y: cy,
        text: fitted,
        align: 'end',
        fontSize: baseSize,
        fill: 'var(--color-text-secondary)'
      });
    }

    let prevColRight = -Infinity;
    const headerY = bounds.y + Math.max(baseSize / 2 + 2, (topHeight - 4) / 2);
    for (let c = 0; c < xKeys.length; c++) {
      const cx = gridX + c * slotW + slotW / 2;
      const fitted = fitLabel(xLabels.get(xKeys[c])!, Math.max(0, slotW - 4), measure);
      if (!fitted) continue;
      const w = measure(fitted);
      const left = cx - w / 2;
      if (left < prevColRight + 4) continue;
      prevColRight = left + w;
      model.marks.push({
        kind: 'text',
        x: cx,
        y: headerY,
        text: fitted,
        align: 'center',
        fontSize: baseSize,
        fill: 'var(--color-text-secondary)'
      });
    }
  }

  if (showLegend) {
    const legendTop = gridY + gridH + 12;
    const barH = 8;
    const tickY = legendTop + barH + Math.ceil(baseSize * 0.7) + 4;
    const swatchW = 14;
    const swatchH = 10;
    const swatchY = legendTop - 1;

    const formatTick = (value: number): string => {
      const normalized = value === 0 ? 0 : value;
      if (valueDisplay) {
        return formatQuantity(
          String(normalized),
          { divisor: '1', decimals: valueDisplay.decimals, unit: valueDisplay.unit },
          locale
        );
      }
      return compactFormat(normalized, locale);
    };

    const rawTicks =
      scaleMode === 'diverging'
        ? [midpoint - halfSpan, midpoint, midpoint + halfSpan]
        : [dataMin, dataMax];
    let tickLabels = rawTicks.map(formatTick);
    if (!valueDisplay && new Set(tickLabels).size !== tickLabels.length && dataMin !== dataMax) {
      tickLabels = rawTicks.map((v) => formatInspectionNumber(v === 0 ? 0 : v, locale));
    }

    const fullLowLabel =
      hasLowSample && formattedThreshold ? `Low sample (n < ${formattedThreshold})` : 'Low sample';
    const shortLowLabel = 'Low sample';
    const missingLabel = 'No data';

    const measureSwatches = (lowText: string) => {
      let total = 0;
      if (hasLowSample) total += swatchW + 6 + measure(lowText);
      if (hasMissing) total += (total > 0 ? 16 : 0) + swatchW + 6 + measure(missingLabel);
      return total;
    };

    let lowText = fullLowLabel;
    let swatchBlockW = measureSwatches(lowText);
    const minBarW = hasData ? 84 : 0;
    const gapToSwatches = hasData && swatchBlockW > 0 ? 18 : 0;

    if (hasData && swatchBlockW > 0 && minBarW + gapToSwatches + swatchBlockW > gridW) {
      lowText = shortLowLabel;
      swatchBlockW = measureSwatches(lowText);
    }

    const showSwatches =
      swatchBlockW > 0 && (!hasData || minBarW + gapToSwatches + swatchBlockW <= gridW);
    const availBarW = showSwatches ? gridW - swatchBlockW - gapToSwatches : gridW;
    const barW = hasData ? Math.min(220, Math.max(Math.min(84, gridW), availBarW)) : 0;
    const barX = gridX;

    if (hasData && barW >= 32) {
      model.marks.push({
        kind: 'rect',
        x: barX,
        y: legendTop,
        width: barW,
        height: barH,
        fill: 'none',
        gradient: scaleMode === 'diverging' ? DIV_STOPS : SEQ_STOPS,
        stroke: 'var(--color-border)',
        strokeWidth: 1,
        radius: 2
      });
      if (scaleMode === 'diverging') {
        const midX = barX + barW / 2;
        model.marks.push({
          kind: 'path',
          d: `M${midX},${legendTop - 1}V${legendTop + barH + 1}`,
          fill: 'none',
          stroke: 'var(--color-text-tertiary)',
          strokeWidth: 1
        });
      }
      const minText = tickLabels[0];
      const maxText = tickLabels[tickLabels.length - 1];
      const minW = measure(minText);
      const maxW = measure(maxText);
      model.marks.push({
        kind: 'text',
        x: barX,
        y: tickY,
        text: minText,
        align: 'start',
        fontSize: baseSize,
        fill: 'var(--color-text-secondary)'
      });
      if (minW + maxW + 8 <= barW) {
        model.marks.push({
          kind: 'text',
          x: barX + barW,
          y: tickY,
          text: maxText,
          align: 'end',
          fontSize: baseSize,
          fill: 'var(--color-text-secondary)'
        });
      }
      if (scaleMode === 'diverging') {
        const midText = tickLabels[1];
        const midW = measure(midText);
        if (minW + midW + maxW + 16 <= barW) {
          model.marks.push({
            kind: 'text',
            x: barX + barW / 2,
            y: tickY,
            text: midText,
            align: 'center',
            fontSize: baseSize,
            fill: 'var(--color-text-secondary)'
          });
        }
      }
    }

    if (showSwatches) {
      let sx = hasData && barW >= 32 ? barX + barW + gapToSwatches : gridX;
      const swatchTextY = swatchY + swatchH / 2;
      if (hasLowSample) {
        model.marks.push({
          kind: 'rect',
          x: sx,
          y: swatchY,
          width: swatchW,
          height: swatchH,
          fill: LOW_SAMPLE_SWATCH_FILL,
          hatch: true,
          stroke: 'var(--color-border)',
          strokeWidth: 1,
          radius: 2
        });
        model.marks.push({
          kind: 'text',
          x: sx + swatchW + 6,
          y: swatchTextY,
          text: lowText,
          align: 'start',
          fontSize: baseSize,
          fill: 'var(--color-text-secondary)'
        });
        sx += swatchW + 6 + measure(lowText) + 16;
      }
      if (hasMissing) {
        model.marks.push({
          kind: 'rect',
          x: sx,
          y: swatchY,
          width: swatchW,
          height: swatchH,
          fill: MISSING_FILL,
          stroke: MISSING_BORDER,
          strokeWidth: 1.25,
          dash: [3, 2],
          radius: 2
        });
        model.marks.push({
          kind: 'text',
          x: sx + swatchW + 6,
          y: swatchTextY,
          text: missingLabel,
          align: 'start',
          fontSize: baseSize,
          fill: 'var(--color-text-secondary)'
        });
      }
    }
  }

  return model;
};
