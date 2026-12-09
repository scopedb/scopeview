import { layoutContext, type MetricLayout } from './layout-common.js';
import { categoryContext } from './categories.js';
import { fitLabel } from '../../core/labels.js';
import { ABSENCE_MISSING } from '../../data/absence.js';
import { formatMetricQuantity as formatQuantity } from './quantity.js';
import { linear } from './scale.js';
import { buildSparklineSceneMarks } from '../../data/sparkline.js';
import { sparklineGap as tokenSparklineGap } from '../../theme/visual-tokens.js';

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
  const own = <T>(record: Record<string, T> | undefined, key: string) =>
    record && Object.hasOwn(record, key) ? record[key] : undefined;
  const rowSparklines = compiled.document.options?.rowSparklines;
  const rowLinks = compiled.document.options?.rowLinks;
  const hasSparklines =
    !staticView &&
    width >= 280 &&
    items.some((item) => own(rowSparklines, item.label) !== undefined);
  const rowValue = (item: (typeof items)[number]) =>
    item.value === null ? ABSENCE_MISSING : formatQuantity(item.raw, display, locale);
  const labelWidth = staticView ? 0 : Math.min(width * 0.3, 160);
  const valueWidth = staticView
    ? 0
    : Math.min(width * 0.28, Math.max(50, ...items.map((item) => measure(rowValue(item)))));
  const sparkWidth = hasSparklines ? Math.min(68, Math.max(44, width * 0.15)) : 0;
  const sparkGap = hasSparklines ? tokenSparklineGap : 0;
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
    const href = own(rowLinks, item.label);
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
    const interaction = makeInteraction(item, {
      x: item.value === null ? x(0) : x(item.value),
      y: middle
    });
    const rowSpark = hasSparklines ? own(rowSparklines, item.label) : undefined;
    if (rowSpark !== undefined) {
      const spark = buildSparklineSceneMarks(
        rowSpark,
        {
          left: sparkLeft,
          top: y + rowHeight * 0.18,
          width: sparkWidth,
          height: rowHeight * 0.64
        },
        item.lineColor,
        locale
      );
      model.marks.push(...spark.marks);
      interaction.tooltip.rows = [
        ...interaction.tooltip.rows,
        { label: 'Trend', value: spark.ariaLabel, color: spark.color }
      ];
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
        text: fitLabel(rowValue(item), valueWidth, measure),
        align: 'end',
        fill: item.value === null ? 'var(--color-text-secondary)' : 'var(--color-text-primary)'
      });
    }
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
