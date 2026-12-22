import type { CompiledChart } from './compile.js';
import { fail } from '../../data/validation.js';

// One token per compiled snapshot, reused across layout, theme and visibility changes.
const scopes = new WeakMap<object, object>();
export function localScope(snapshot: object) {
  let scope = scopes.get(snapshot);
  if (!scope) {
    scope = {};
    scopes.set(snapshot, scope);
  }
  return scope;
}

/** Host policy only. The v1 document and its cached source rows remain untouched. */
export function identifyScatter(chart: CompiledChart, field?: string): CompiledChart {
  if (field === undefined || chart.config.mapping.kind !== 'scatter') return chart;
  const columns = chart.dataset.columns.filter((c) => c.field.name === field);
  if (columns.length !== 1) fail('options.scatterId', 'Expected a unique field name.');
  const {
    columnIndex,
    field: { data_type }
  } = columns[0];
  const seen = new Set<string>();
  const scatterKeys = chart.document.data.rows.map((row) => {
    const id = row[columnIndex];
    if (!id || seen.has(id)) fail('options.scatterId', 'Expected unique nonempty IDs.');
    seen.add(id);
    return JSON.stringify([field, data_type, id]);
  });
  return { ...chart, scatterKeys };
}
