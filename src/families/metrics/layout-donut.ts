import { layoutContext, add, type MetricLayout } from './layout-common.js';
import { compactFormat, formatInspectionNumber } from '../../data/compact-format.js';
import { formatShare, SHARE_DECIMALS } from '../../data/number-format.js';
import { formatMetricQuantity as formatQuantity } from './quantity.js';
import type { ResultRow } from '../../data/result.js';
import { fitLabel } from '../../core/labels.js';
import type { MeasureText, PlotRect, SceneMark } from '../../core/scene.js';
import { chartColumn, chartColumnLabel } from './dataset.js';
import { prepareDistributionData } from './prepared.js';
import { ringSectorPath } from './radial-geometry.js';
import {
  donutHoverExpansion as tokenDonutHoverExpansion,
  donutHoverExpansionRatio as tokenDonutHoverExpansionRatio,
  donutLeaderWidth as tokenDonutLeaderWidth
} from '../../theme/visual-tokens.js';
const surface = 'var(--color-surface)';
const leaderStroke = 'var(--color-chart-leader)';

interface DonutCallout {
  text: string;
  mid: number;
  side: 1 | -1;
  priority: number;
  naturalY: number;
}

const pt = (x: number, y: number) => `${Number(x.toFixed(2))},${Number(y.toFixed(2))}`;

/** Place donut callouts with balanced vertical de-overlapping and non-crossing 2-segment elbows. */
function layoutDonutLabels(
  candidates: readonly DonutCallout[],
  cx: number,
  cy: number,
  radius: number,
  bounds: PlotRect,
  measure: MeasureText
): SceneMark[] {
  const startR = radius + 3;
  const elbowR = radius + 12;
  const lineEndR = radius + 22;
  const textGap = 5;
  const lineHeight = (14 * (measure.fontSize ?? 11)) / 11;
  const minGap = lineHeight + 4;
  const minY = bounds.y + lineHeight / 2;
  const maxY = bounds.y + bounds.height - lineHeight / 2;
  if (maxY < minY) return [];
  const maxCount = Math.floor((maxY - minY) / minGap) + 1;
  const result: SceneMark[] = [];

  for (const side of [1, -1] as const) {
    const lineEndX = cx + side * lineEndR;
    const textX = lineEndX + side * textGap;
    const availW = side === 1 ? bounds.x + bounds.width - textX : textX - bounds.x;
    if (availW <= 0) continue;

    let group = candidates
      .filter((c) => c.side === side)
      .map((c) => ({ ...c, fitted: fitLabel(c.text, availW, measure, 4) }))
      .filter((c) => c.fitted.length > 0);
    if (!group.length) continue;

    if (group.length > maxCount) {
      group = [...group].sort((a, b) => b.priority - a.priority).slice(0, maxCount);
    }
    group.sort((a, b) => a.naturalY - b.naturalY);

    // Pool Adjacent Violators Algorithm (PAVA) keeps vertical spacing >= minGap with minimum shift.
    const blocks: { sum: number; count: number }[] = [];
    for (let i = 0; i < group.length; i++) {
      blocks.push({ sum: group[i].naturalY - i * minGap, count: 1 });
      while (blocks.length >= 2) {
        const prev = blocks[blocks.length - 2];
        const curr = blocks[blocks.length - 1];
        if (prev.sum / prev.count <= curr.sum / curr.count) break;
        prev.sum += curr.sum;
        prev.count += curr.count;
        blocks.pop();
      }
    }
    const ys: number[] = [];
    let index = 0;
    for (const block of blocks) {
      const base = block.sum / block.count;
      for (let k = 0; k < block.count; k++) ys.push(base + index++ * minGap);
    }
    if (ys[0] < minY) {
      ys[0] = minY;
      for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + minGap);
    }
    if (ys[ys.length - 1] > maxY) {
      ys[ys.length - 1] = maxY;
      for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.min(ys[i], ys[i + 1] - minGap);
    }

    for (let i = 0; i < group.length; i++) {
      const item = group[i];
      const resolvedY = ys[i];
      const cos = Math.cos(item.mid);
      const sin = Math.sin(item.mid);
      const startX = cx + cos * startR;
      const startY = cy + sin * startR;
      const dy = resolvedY - cy;
      const rawElbowDist = Math.abs(cos) * elbowR;
      const ringClearDist = Math.abs(dy) < elbowR ? Math.sqrt(elbowR * elbowR - dy * dy) : 0;
      const startDist = Math.abs(cos) * startR;
      const elbowDist = Math.min(
        lineEndR - 8,
        Math.max(rawElbowDist, ringClearDist, startDist + 4)
      );
      const elbowX = cx + side * elbowDist;
      result.push({
        kind: 'path',
        d: `M${pt(startX, startY)}L${pt(elbowX, resolvedY)}L${pt(lineEndX, resolvedY)}`,
        fill: 'none',
        stroke: leaderStroke,
        strokeWidth: tokenDonutLeaderWidth
      });
      result.push({
        kind: 'text',
        x: textX,
        y: resolvedY,
        text: item.fitted,
        align: side === 1 ? 'start' : 'end',
        fill: 'var(--color-text-secondary)'
      });
    }
  }
  return result;
}

export const layoutDonut: MetricLayout = (
  compiled,
  hidden,
  width,
  height,
  measure,
  axes = 'full'
) => {
  const {
    dataset,
    config: { mapping }
  } = compiled;
  if (mapping.kind !== 'distribution')
    throw new TypeError('A donut layout requires a distribution mapping.');
  const { model, finish, visible, showLabels, miniature } = layoutContext(
    compiled,
    hidden,
    width,
    height,
    measure,
    axes
  );
  model.emphasis = 'radial';
  const rows = prepareDistributionData(dataset, mapping).filter((row) => !hidden.has(row.category));
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  if (!Number.isFinite(total))
    throw new Error('The distribution total exceeds finite number precision.');
  const column = chartColumn(dataset, mapping.value)!;
  const categoryLabel = chartColumnLabel(dataset, mapping.category);
  const display = compiled.displays.get(mapping.value);
  const locale = compiled.document.options?.locale;
  const formatTotal = (sources: readonly ResultRow[], fallback: number): string => {
    if (!sources.length)
      return display ? formatQuantity('0', display, locale) : compactFormat(0, locale);
    const raw = sources.map((source) => source[column.columnIndex]);
    if (raw.length === 1) return formatQuantity(raw[0], display, locale);
    if (raw.every((value) => value !== null && /^[+-]?\d+$/.test(value.trim())))
      return formatQuantity(
        String(raw.reduce((sum, value) => sum + BigInt(value!.trim()), 0n)),
        display,
        locale
      );
    return display
      ? formatQuantity(
          String(fallback),
          { divisor: '1', decimals: display.decimals, unit: display.unit },
          locale
        )
      : formatInspectionNumber(fallback, locale);
  };
  const radius = showLabels
      ? Math.min(height * 0.35, width * 0.28)
      : Math.min(width, height) * 0.41,
    inner = radius * 0.61;
  const cx = width / 2,
    cy = height / 2;
  const callouts: DonutCallout[] = [];
  let angle = -Math.PI / 2;
  for (const row of rows) {
    const fraction = total > 0 ? row.value / total : 0,
      end = angle + fraction * Math.PI * 2;
    const mid = (angle + end) / 2;
    const key = `slice:category:${row.id}`;
    const fill = visible.find((s) => s.name === row.category)!.color;
    if (fraction > 0)
      model.marks.push({
        kind: 'path',
        d: ringSectorPath(cx, cy, angle, end, radius, inner),
        fill,
        stroke: surface,
        key
      });
    add(
      model,
      {
        key,
        sources: row.sources,
        points: [],
        ...(fraction > 0
          ? {
              radial: {
                expandedPath: ringSectorPath(
                  cx,
                  cy,
                  angle,
                  end,
                  radius +
                    Math.min(tokenDonutHoverExpansion, radius * tokenDonutHoverExpansionRatio),
                  inner
                )
              }
            }
          : {}),
        anchor: {
          x: cx + (Math.cos(mid) * (inner + radius)) / 2,
          y: cy + (Math.sin(mid) * (inner + radius)) / 2
        }
      },
      () => ({
        title: row.category,
        color: fill,
        context: `${categoryLabel} · Share of visible total`,
        rows: [
          {
            label: chartColumnLabel(dataset, mapping.value),
            format: 'number',
            value: formatTotal(row.sources, row.value)
          },
          { label: 'Share', value: formatShare(fraction, SHARE_DECIMALS, locale), format: 'number' }
        ]
      })
    );
    if (showLabels && fraction > 0) {
      const side = Math.cos(mid) >= 0 ? 1 : -1;
      callouts.push({
        text: `${row.category} ${model.interactionByKey.get(key)!.tooltip.rows[0].value}`,
        mid,
        side,
        priority: fraction,
        naturalY: cy + Math.sin(mid) * (radius + 12)
      });
    }
    angle = end;
  }
  if (showLabels) {
    model.labels = layoutDonutLabels(
      callouts,
      cx,
      cy,
      radius,
      { x: 4, y: 4, width: width - 8, height: height - 8 },
      measure
    );
  }
  if (!miniature) {
    const allSources = rows.flatMap((row) => row.sources);
    model.center = {
      value: display ? formatTotal(allSources, total) : compactFormat(total, locale),
      label: chartColumnLabel(dataset, mapping.value)
    };
  }
  return finish(model);
};
