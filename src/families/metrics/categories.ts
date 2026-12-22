import { localScope } from './identity.js';
import type { CompiledChart } from './document.js';
import type { ChartScene, SceneInteraction } from '../../core/scene.js';
import { ABSENCE_NULL } from '../../data/absence.js';
import { formatShare, SHARE_DECIMALS } from '../../data/number-format.js';
import { formatMetricQuantity as formatQuantity } from './quantity.js';
import { chartColumn } from './dataset.js';
import { groupSeriesName } from './prepared.js';
import type { ResultRow } from '../../data/result.js';

export interface CategoryDatum {
  key: string;
  label: string;
  value: number | null;
  raw: string | null;
  source: ResultRow;
  color: string;
  /** High-contrast `-line` identity paint paired with `color` (used by inline row sparklines). */
  lineColor: string;
}
/** Ranked results remain in returned order; no implicit re-aggregation or ranking. */
function categoryData(compiled: CompiledChart): CategoryDatum[] {
  const { dataset, config } = compiled;
  const mapping = config.mapping;
  const category =
    mapping.kind === 'distribution' ? mapping.category : mapping.kind === 'axis' ? mapping.x : null;
  const metric =
    mapping.kind === 'distribution' ? mapping.value : mapping.kind === 'axis' ? mapping.y[0] : null;
  if (!category || !metric)
    throw new TypeError('A category family requires one category and measure.');
  const c = chartColumn(dataset, category)!,
    v = chartColumn(dataset, metric)!;
  const byName = new Map(compiled.series.map((series) => [series.name, series]));
  for (const item of compiled.series[0]?.categories ?? []) byName.set(item.name, item);
  const fallback = compiled.series[0];
  return dataset.rows.map((row) => {
    const label = groupSeriesName(row.source[c.columnIndex]),
      value = row.values[v.columnIndex],
      s = byName.get(label) ?? fallback,
      color = s?.color ?? 'var(--color-chart-series-1)';
    return {
      key: row.id,
      label,
      value: typeof value === 'number' ? value : null,
      raw: row.source[v.columnIndex],
      source: row.source,
      color,
      lineColor: s?.lineColor ?? 'var(--color-chart-series-1-line)'
    };
  });
}

export function categoryContext(
  compiled: CompiledChart,
  model: ChartScene,
  hidden: ReadonlySet<string>
) {
  const { width, height } = model,
    { config, dataset } = compiled;
  const mapping = config.mapping;
  const metric =
    mapping.kind === 'distribution' ? mapping.value : mapping.kind === 'axis' ? mapping.y[0] : null;
  if (!metric) throw new TypeError('A category layout requires one measure.');
  const column = chartColumn(dataset, metric)!;
  const display = compiled.displays.get(metric);
  const locale = compiled.document.options?.locale;
  const rows = categoryData(compiled);
  const labels = new Set(rows.map((item) => item.label));
  const items = rows.filter((item) => !hidden.has(item.label));
  // Repeated labels cannot identify independent observations.
  const identityScope = labels.size === rows.length ? undefined : localScope(compiled);
  if (!identityScope) for (const item of items) item.key = `rank:${item.label}`;
  const staticView = compiled.document.options?.presentation === 'sparkline';
  const ranked = config.displayType !== 'treemap';
  const maximum = Math.max(0, ...items.map((item) => item.value ?? 0));
  const scaledTotal = items.reduce(
    (sum, item) => sum + (maximum > 0 ? (item.value ?? 0) / maximum : 0),
    0
  );
  const bounds = { x: 8, y: 8, width: Math.max(1, width - 16), height: Math.max(1, height - 16) };
  model.rect = bounds;
  const makeInteraction = (
    item: CategoryDatum,
    anchor: { x: number; y: number }
  ): SceneInteraction => ({
    key: item.key,
    identityScope,
    sources: [item.source],
    anchor,
    points: [],
    tooltip: {
      title: item.label,
      color: item.color,
      ...(!ranked ? { context: 'Share of visible total' } : {}),
      rows: [
        {
          label: column.label,
          value: formatQuantity(item.raw, display, locale),
          format: 'number'
        },
        ...(!ranked
          ? [
              {
                label: 'Share',
                value:
                  item.value === null
                    ? ABSENCE_NULL
                    : formatShare(
                        maximum > 0 ? item.value / maximum / scaledTotal : 0,
                        SHARE_DECIMALS,
                        locale
                      ),
                format: 'number' as const
              }
            ]
          : [])
      ]
    }
  });
  return { items, staticView, display, locale, bounds, makeInteraction };
}
