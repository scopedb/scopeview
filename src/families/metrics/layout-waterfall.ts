import { localScope } from './identity.js';
import { add, frame, layoutContext, yTicks, type MetricLayout } from './layout-common.js';
import { chartColumn, chartValue } from './dataset.js';
import { groupSeriesName } from './prepared.js';
import { resolveValueAxis } from './scale.js';
import { layoutDataLabels, type DataLabel } from '../../core/labels.js';
import type { InspectionRow, PlotRect } from '../../core/scene.js';
import { formatMetricQuantity as formatQuantity } from './quantity.js';
import { MINUS_SIGN } from '../../data/number-format.js';
import type { ResultRow } from '../../data/result.js';

type StepRole = 'increase' | 'decrease' | 'flat' | 'subtotal' | 'total';

interface WaterfallStep {
  category: string;
  role: StepRole;
  isTotal: boolean;
  delta: number | null;
  rawDelta: string | null;
  start: number;
  end: number;
  source: ResultRow;
}

const TOTAL_KINDS = new Set(['total', 'end', 'start', 'balance', 'opening', 'closing']);
const SUBTOTAL_KINDS = new Set(['subtotal', 'net']);

function parseStepKind(
  rawKind: string | null | undefined,
  category: string,
  totals: ReadonlySet<string>
): 'total' | 'subtotal' | 'delta' {
  if (rawKind) {
    const lower = rawKind.trim().toLowerCase();
    if (SUBTOTAL_KINDS.has(lower)) return 'subtotal';
    if (TOTAL_KINDS.has(lower)) return 'total';
  }
  if (totals.has(category)) return 'total';
  return 'delta';
}

function signedQuantity(
  raw: string | null,
  numeric: number,
  isTotal: boolean,
  display: Parameters<typeof formatQuantity>[1],
  locale: string | undefined
): string {
  const formatted = formatQuantity(raw ?? String(numeric), display, locale);
  if (isTotal || numeric === 0) return formatted;
  if (numeric > 0) return formatted.startsWith('+') ? formatted : `+${formatted}`;
  return formatted.startsWith(MINUS_SIGN) || formatted.startsWith('-')
    ? formatted.replace(/^-/, MINUS_SIGN)
    : `${MINUS_SIGN}${formatted}`;
}

export const layoutWaterfall: MetricLayout = (
  compiled,
  hidden,
  width,
  height,
  measure,
  axes = 'full'
) => {
  const { model, full, miniature, compact, finish } = layoutContext(
    compiled,
    hidden,
    width,
    height,
    measure,
    axes
  );
  const { dataset, config } = compiled;
  if (config.mapping.kind !== 'waterfall') return model;

  const categoryCol = chartColumn(dataset, config.mapping.category)!;
  const valueCol = chartColumn(dataset, config.mapping.value)!;
  const kindCol = config.mapping.stepKind
    ? chartColumn(dataset, config.mapping.stepKind)
    : undefined;

  const options = compiled.document.options;
  const locale = options?.locale;
  const display = compiled.displays.get(config.mapping.value);
  const divisor = display?.divisor ? Number(display.divisor) : 1;
  const rawFromScaled = (scaled: number) => String(Number((scaled * divisor).toPrecision(15)));

  const totalsSet = new Set(options?.waterfallTotals ?? []);
  const steps: WaterfallStep[] = [];
  let running = 0;

  for (const row of dataset.rows) {
    const category = groupSeriesName(row.source[categoryCol.columnIndex]);
    const val = chartValue(row, valueCol);
    const rawVal = row.source[valueCol.columnIndex];
    const rawKind = kindCol ? row.source[kindCol.columnIndex] : undefined;
    const stepKind = parseStepKind(rawKind, category, totalsSet);

    if (stepKind === 'total' || stepKind === 'subtotal') {
      const target = typeof val === 'number' && Number.isFinite(val) ? val : running;
      running = target;
      steps.push({
        category,
        role: stepKind,
        isTotal: true,
        delta: typeof val === 'number' && Number.isFinite(val) ? val : target,
        rawDelta: rawVal ?? rawFromScaled(target),
        start: 0,
        end: target,
        source: row.source
      });
      continue;
    }

    if (typeof val !== 'number' || !Number.isFinite(val)) {
      steps.push({
        category,
        role: 'flat',
        isTotal: false,
        delta: null,
        rawDelta: rawVal,
        start: running,
        end: running,
        source: row.source
      });
      continue;
    }

    const start = running;
    const end = Number((running + val).toPrecision(15));
    running = end;
    steps.push({
      category,
      role: val > 0 ? 'increase' : val < 0 ? 'decrease' : 'flat',
      isTotal: false,
      delta: val,
      rawDelta: rawVal,
      start,
      end,
      source: row.source
    });
  }

  if (!steps.length) return finish(model);

  const extentValues: number[] = [0];
  for (const step of steps) {
    extentValues.push(step.start, step.end);
  }
  for (const t of options?.thresholds ?? []) {
    extentValues.push(Number(t.value) / divisor);
    if (t.to !== undefined) extentValues.push(Number(t.to) / divisor);
  }

  const yOpts = options?.yAxis;
  const axis = resolveValueAxis(extentValues, Math.max(2, Math.floor(height / 48)), {
    scale: yOpts?.scale,
    min: yOpts?.min !== undefined ? Number(yOpts.min) / divisor : undefined,
    max: yOpts?.max !== undefined ? Number(yOpts.max) / divisor : undefined,
    softMax: yOpts?.softMax !== undefined ? Number(yOpts.softMax) / divisor : undefined,
    zero: (yOpts?.scale ?? 'linear') !== 'log',
    locale,
    unitFamily: display?.unitFamily
  });

  const showStepLabels = !miniature && !compact && options?.labels !== 'none';
  const topInset = showStepLabels ? 14 : 0;
  const r = frame(width, height, axis, full, measure, topInset, miniature, full, compact);
  model.rect = r;
  const y = (value: number) => axis.project(value, [r.y + r.height, r.y]);
  model.yTicks = yTicks(axis, y);
  if (axis.domain[0] <= 0 && axis.domain[1] >= 0) model.baseline = y(0);
  if (full) {
    model.xTitle = categoryCol.label;
    model.yTitle = valueCol.label;
  }

  // Horizontal threshold bands and lines behind step bars
  for (const t of options?.thresholds ?? []) {
    const toneColor =
      t.tone === 'danger'
        ? 'var(--color-chart-semantic-error-line)'
        : t.tone === 'warning'
          ? 'var(--color-chart-semantic-warning-line)'
          : t.tone === 'success'
            ? 'var(--color-chart-semantic-success-line)'
            : t.tone === 'info'
              ? 'var(--color-chart-semantic-info-line)'
              : 'var(--color-chart-annotation)';
    const y1 = y(Number(t.value) / divisor);
    if (t.to !== undefined) {
      const y2 = y(Number(t.to) / divisor);
      const top = Math.min(y1, y2);
      const bandH = Math.abs(y2 - y1);
      if (bandH > 0)
        model.marks.push({
          kind: 'rect',
          x: r.x,
          y: top,
          width: r.width,
          height: bandH,
          fill: `color-mix(in srgb, ${toneColor} 10%, transparent)`
        });
    }
    model.marks.push({
      kind: 'path',
      d: `M${r.x} ${y1}L${r.x + r.width} ${y1}`,
      fill: 'none',
      stroke: toneColor,
      strokeWidth: 1,
      dash: [4, 3]
    });
  }

  const polarity = options?.waterfallPolarity ?? 'higher-is-better';
  const overrides = options?.colors;

  function stepPaint(step: WaterfallStep): { fill: string; stroke: string; swatch: string } {
    const custom =
      overrides?.[step.category] ?? (step.isTotal ? overrides?.total : overrides?.[step.role]);
    if (custom) {
      const line =
        custom.startsWith('var(') && !custom.endsWith('-line)')
          ? `${custom.slice(0, -1)}-line)`
          : custom;
      return {
        fill: `color-mix(in srgb, ${custom} 76%, var(--color-surface))`,
        stroke: line,
        swatch: line
      };
    }
    if (step.isTotal) {
      const weight = step.role === 'subtotal' ? 28 : 40;
      return {
        fill: `color-mix(in srgb, var(--color-chart-series-1) ${weight}%, var(--color-surface))`,
        stroke: 'color-mix(in srgb, var(--color-chart-series-1-line) 72%, var(--color-surface))',
        swatch: 'var(--color-chart-series-1-line)'
      };
    }
    if (step.role === 'flat') {
      return {
        fill: 'color-mix(in srgb, var(--color-chart-semantic-trace) 24%, var(--color-surface))',
        stroke: 'var(--color-chart-semantic-trace-line)',
        swatch: 'var(--color-chart-semantic-trace-line)'
      };
    }
    if (polarity === 'neutral') {
      const token =
        step.role === 'increase' ? 'var(--color-chart-series-1)' : 'var(--color-chart-series-4)';
      const line = `${token.slice(0, -1)}-line)`;
      return {
        fill: `color-mix(in srgb, ${token} 42%, var(--color-surface))`,
        stroke: line,
        swatch: line
      };
    }
    const good =
      (polarity === 'higher-is-better' && step.role === 'increase') ||
      (polarity === 'lower-is-better' && step.role === 'decrease');
    if (good) {
      return {
        fill: 'color-mix(in srgb, var(--color-chart-semantic-success) 38%, var(--color-surface))',
        stroke: 'var(--color-chart-semantic-success-line)',
        swatch: 'var(--color-chart-semantic-success-line)'
      };
    }
    const badFill =
      polarity === 'lower-is-better'
        ? 'color-mix(in srgb, var(--color-chart-semantic-warning) 36%, var(--color-surface))'
        : 'color-mix(in srgb, var(--color-chart-semantic-error) 38%, var(--color-surface))';
    const badLine =
      polarity === 'lower-is-better'
        ? 'var(--color-chart-semantic-warning-line)'
        : 'var(--color-chart-semantic-error-line)';
    return {
      fill: badFill,
      stroke: badLine,
      swatch: badLine
    };
  }

  const slotWidth = r.width / steps.length;
  const barWidth = Math.max(2, Math.min(56, slotWidth * 0.64));
  const dataLabels: DataLabel[] = [];
  const barGeoms: { x: number; width: number; endY: number; valid: boolean }[] = [];

  steps.forEach((step, index) => {
    const centerX = r.x + (index + 0.5) * slotWidth;
    const barX = centerX - barWidth / 2;
    model.xTicks.push({ position: centerX, label: step.category });

    const yStart = y(step.start);
    const yEnd = y(step.end);
    barGeoms.push({
      x: barX,
      width: barWidth,
      endY: yEnd,
      valid: step.delta !== null
    });

    if (step.delta === null) {
      const key = `waterfall:${index}`;
      add(
        model,
        {
          key,
          identityScope: localScope(compiled),
          sources: [step.source],
          anchor: { x: centerX, y: yEnd },
          points: [],
          hitRect: { x: centerX - slotWidth / 2, y: r.y, width: slotWidth, height: r.height }
        },
        () => ({
          title: step.category,
          rows: [
            { label: valueCol.label, value: 'NULL', format: 'code' },
            {
              label: 'Running total',
              value: formatQuantity(rawFromScaled(step.end), display, locale),
              format: 'number'
            }
          ]
        })
      );
      return;
    }

    const paint = stepPaint(step);
    const rawTop = Math.min(yStart, yEnd);
    const rawHeight = Math.abs(yEnd - yStart);
    const heightPx = Math.max(2, rawHeight);
    const topPx = rawHeight < 2 ? rawTop - (2 - rawHeight) / 2 : rawTop;
    const key = `waterfall:${index}`;
    const barRect: PlotRect = {
      x: barX,
      y: topPx,
      width: barWidth,
      height: heightPx
    };

    model.marks.push({
      kind: 'rect',
      key,
      ...barRect,
      fill: paint.fill,
      stroke: paint.stroke,
      strokeWidth: 1,
      radius: barWidth >= 6 && heightPx >= 5 ? 2 : 0
    });

    if (showStepLabels) {
      const text = signedQuantity(step.rawDelta, step.delta, step.isTotal, display, locale);
      const downward = !step.isTotal && step.delta < 0;
      const labelY = downward
        ? Math.min(r.y + r.height - 7, topPx + heightPx + 10)
        : Math.max(r.y - topInset + 7, topPx - 8);
      dataLabels.push({
        text,
        x: centerX - measure(text) / 2,
        y: labelY
      });
    }

    const roleLabel =
      step.role === 'total'
        ? 'Total'
        : step.role === 'subtotal'
          ? 'Subtotal'
          : step.role === 'increase'
            ? 'Increase'
            : step.role === 'decrease'
              ? 'Decrease'
              : 'Unchanged';
    const deltaFormatted = signedQuantity(step.rawDelta, step.delta, step.isTotal, display, locale);
    const totalFormatted = formatQuantity(
      step.isTotal && step.rawDelta !== null ? step.rawDelta : rawFromScaled(step.end),
      display,
      locale
    );

    add(
      model,
      {
        key,
        identityScope: localScope(compiled),
        sources: [step.source],
        anchor: { x: centerX, y: topPx },
        points: [{ x: centerX, y: yEnd, color: paint.swatch }],
        hitRect: {
          x: centerX - slotWidth / 2,
          y: r.y,
          width: slotWidth,
          height: r.height
        }
      },
      () => {
        const rows: InspectionRow[] = step.isTotal
          ? [{ label: roleLabel, value: totalFormatted, format: 'number', color: paint.swatch }]
          : [
              { label: 'Change', value: deltaFormatted, format: 'number', color: paint.swatch },
              { label: 'Running total', value: totalFormatted, format: 'number' },
              {
                label: 'Bridge',
                value: `${formatQuantity(rawFromScaled(step.start), display, locale)} → ${totalFormatted}`,
                format: 'number'
              }
            ];
        return {
          title: step.category,
          context: roleLabel,
          color: paint.swatch,
          previewRows: rows.slice(0, 2),
          rows
        };
      }
    );
  });

  // Dashed horizontal connector bridges between consecutive steps (inserted beneath bars)
  const bridges: typeof model.marks = [];
  for (let i = 0; i < barGeoms.length - 1; i++) {
    const curr = barGeoms[i];
    const next = barGeoms[i + 1];
    if (!curr.valid && !next.valid) continue;
    const x1 = curr.x + curr.width;
    const x2 = next.x;
    if (x2 <= x1 + 1) continue;
    bridges.push({
      kind: 'path',
      d: `M${x1} ${curr.endY}L${x2} ${curr.endY}`,
      fill: 'none',
      stroke: 'var(--color-chart-axis)',
      strokeWidth: 1,
      dash: [3, 3]
    });
  }
  if (bridges.length) model.marks.unshift(...bridges);

  if (showStepLabels && dataLabels.length) {
    model.labels = layoutDataLabels(
      dataLabels,
      { x: r.x - 4, y: 2, width: r.width + 8, height: r.y + r.height + 2 },
      measure
    );
  }

  return finish(model);
};
