import { layoutContext, type MetricLayout } from './layout-common.js';
import { categoryContext } from './categories.js';
import { fitLabel } from '../../core/labels.js';
import { formatQuantity } from '../../data/semantics.js';
import { linear } from './scale.js';
import type { ChartScene } from '../../core/scene.js';

const round = (n: number) => Number(n.toFixed(2));

function appendRowSparkline(
  model: ChartScene,
  values: readonly (string | null)[],
  left: number,
  top: number,
  width: number,
  height: number,
  color: string
) {
  const numeric: (number | null)[] = [];
  let min = Infinity,
    max = -Infinity,
    count = 0;
  for (const raw of values) {
    if (raw === null) {
      numeric.push(null);
      continue;
    }
    const n = Number(raw);
    numeric.push(n);
    if (n < min) min = n;
    if (n > max) max = n;
    count++;
  }
  if (!count || width < 8 || height < 6) return;
  const padX = 2,
    padY = Math.min(3, height * 0.2),
    innerW = width - padX * 2,
    innerH = height - padY * 2,
    halfMin = min / 2,
    halfSpan = max / 2 - halfMin;
  const xAt = (i: number) =>
    values.length === 1 ? left + width / 2 : left + padX + (i / (values.length - 1)) * innerW;
  const yAt = (v: number) =>
    halfSpan === 0
      ? top + height / 2
      : top + height - padY - ((v / 2 - halfMin) / halfSpan) * innerH;
  const subpaths: string[] = [];
  let segment: { x: number; y: number }[] = [];
  const flush = () => {
    if (!segment.length) return;
    if (segment.length === 1) {
      model.marks.push({
        kind: 'circle',
        x: segment[0].x,
        y: segment[0].y,
        radius: 1.75,
        fill: color
      });
    } else {
      subpaths.push(segment.map((p, i) => `${i ? 'L' : 'M'}${round(p.x)},${round(p.y)}`).join(''));
    }
    segment = [];
  };
  for (let i = 0; i < numeric.length; i++) {
    const n = numeric[i];
    if (n === null) flush();
    else segment.push({ x: round(xAt(i)), y: round(yAt(n)) });
  }
  flush();
  if (subpaths.length)
    model.marks.push({
      kind: 'path',
      d: subpaths.join(' '),
      fill: 'none',
      stroke: color,
      strokeWidth: 1.5
    });
}

export const layoutTopList: MetricLayout = (
  compiled,
  hidden,
  width,
  height,
  measure,
  axes = 'full'
) => {
  const { model } = layoutContext(compiled, hidden, width, height, measure, axes);
  const { items, staticView, display, locale, bounds, makeInteraction } = categoryContext(
    compiled,
    model,
    hidden
  );
  model.emphasis = 'row';
  const rowSparklines = compiled.document.options?.rowSparklines;
  const rowLinks = compiled.document.options?.rowLinks;
  const hasSparklines =
    !staticView &&
    width >= 280 &&
    !!rowSparklines &&
    items.some(
      (item) =>
        Object.hasOwn(rowSparklines, item.label) && (rowSparklines[item.label]?.length ?? 0) > 0
    );
  const labelWidth = staticView ? 0 : Math.min(width * 0.3, 160);
  const valueWidth = staticView
    ? 0
    : Math.min(
        width * 0.28,
        Math.max(50, ...items.map((item) => measure(formatQuantity(item.raw, display, locale))))
      );
  const sparkWidth = hasSparklines ? Math.min(68, Math.max(44, width * 0.15)) : 0;
  const sparkGap = hasSparklines ? 10 : 0;
  const left = bounds.x + labelWidth,
    right = Math.max(left + 1, width - valueWidth - 16 - sparkWidth - sparkGap);
  const sparkLeft = right + sparkGap;
  const max = Math.max(0, ...items.map((item) => item.value ?? 0)),
    min = Math.min(0, ...items.map((item) => item.value ?? 0));
  const x = linear([min, max || (min ? 0 : 1)], [left, right]);
  const rowHeight = bounds.height / Math.max(1, items.length);
  for (const [i, item] of items.entries()) {
    const y = bounds.y + i * rowHeight,
      middle = y + rowHeight / 2;
    const href = rowLinks && Object.hasOwn(rowLinks, item.label) ? rowLinks[item.label] : undefined;
    // The transparent row is an inspection surface for zero and NULL too.
    model.marks.push({
      kind: 'rect',
      x: bounds.x,
      y,
      width: bounds.width,
      height: rowHeight,
      fill: 'transparent',
      key: item.key
    });
    if (item.value !== null && item.value !== 0)
      model.marks.push({
        kind: 'rect',
        x: Math.min(x(0), x(item.value)),
        y: y + rowHeight * 0.14,
        width: Math.abs(x(item.value) - x(0)),
        height: rowHeight * 0.72,
        fill: item.color,
        key: item.key
      });
    if (hasSparklines) {
      const series =
        rowSparklines && Object.hasOwn(rowSparklines, item.label)
          ? rowSparklines[item.label]
          : undefined;
      if (series?.length)
        appendRowSparkline(
          model,
          series,
          sparkLeft,
          y + rowHeight * 0.18,
          sparkWidth,
          rowHeight * 0.64,
          item.color
        );
    }
    if (
      !staticView &&
      (!(measure.fontSize && measure.fontSize > 11) || rowHeight >= measure.fontSize + 4)
    ) {
      const displayLabel = href ? `${item.label} ↗` : item.label;
      model.marks.push({
        kind: 'text',
        x: bounds.x,
        y: middle,
        text: fitLabel(displayLabel, labelWidth - 8, measure),
        fill: href ? 'var(--color-text-brand)' : 'var(--color-text-secondary)'
      });
      model.marks.push({
        kind: 'text',
        x: width - 8,
        y: middle,
        text: fitLabel(formatQuantity(item.raw, display, locale), valueWidth, measure),
        align: 'end',
        fill: 'var(--color-text-primary)'
      });
    }
    const interaction = makeInteraction(item, {
      x: item.value === null ? x(0) : x(item.value),
      y: middle
    });
    if (href) {
      interaction.href = href;
      interaction.tooltip.context = interaction.tooltip.context
        ? `${interaction.tooltip.context} · ${href}`
        : href;
    }
    model.interactions.push(interaction);
    model.interactionByKey.set(item.key, interaction);
  }
  if (min < 0)
    model.marks.push({
      kind: 'path',
      d: `M${x(0)},${bounds.y}V${bounds.y + bounds.height}`,
      fill: 'none',
      stroke: 'var(--color-chart-axis)'
    });
  return model;
};
