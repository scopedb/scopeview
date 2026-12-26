import type { ChartFieldRef, ResultRow } from '../data/result.js';
import type { QuantityDisplay } from '../data/semantics.js';
import type { CompiledChart } from '../families/metrics/document.js';
import type { BoundView, Reading, Snapshot, ViewNode } from './types.js';

export interface Leaf {
  node: Extract<ViewNode, { kind: 'table' | 'chart' }>;
  snapshot: Snapshot;
  chart?: CompiledChart;
  columns: {
    index: number;
    label: string;
    field: ChartFieldRef;
    display?: QuantityDisplay;
  }[];
  barIndices?: ReadonlySet<number>;
  rows: readonly ResultRow[];
  step?: number;
  timeField?: ChartFieldRef;
  window?: { start: number; end: number };
  at(row: ResultRow): number | null;
  reading(rows: readonly ResultRow[]): Reading;
}
export interface Plan {
  root: ViewNode;
  leaves: Map<string, Leaf>;
}
// Public subpaths are bundled separately. Only share access to already-bound views.
export const viewPlans = new WeakMap<BoundView, Plan>();
export function planOf(view: BoundView): Plan {
  const plan = viewPlans.get(view);
  if (!plan) throw new TypeError('Expected a bound ScopeView view.');
  return plan;
}
