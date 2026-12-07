import { createChart } from './views/chart.js';
import { createTrace } from './trace.js';
import { createFlame } from './flame.js';
import type { ViewOptions, ChartView } from './views/view.js';

export { createChart, createTrace, createFlame };
export {
  createScalar,
  type ScalarDelta,
  type ScalarDeltaDirection,
  type ScalarDeltaOutcome,
  type ScalarDeltaPolarity,
  type ScalarInput,
  type ScalarSparkline,
  type ScalarValue,
  type SparklineSpec
} from './scalar.js';
export type { ChartView, ChartTheme, ThemeConfig, ThemeMode, ViewOptions } from './views/view.js';
export type {
  InspectionContext,
  HierarchyInspectionContext,
  MetricInspectionContext,
  TraceInspectionContext,
  ProfileInspectionContext
} from './core/inspection-context.js';
export type { AxisMode } from './core/scene.js';

/** Use a family entry when its kind is known, so other families need not be shipped. */
export function createVisualization(
  host: HTMLElement,
  document: unknown,
  options: ViewOptions<unknown> = {}
): ChartView {
  const kind =
    document && typeof document === 'object' && 'kind' in document ? document.kind : undefined;
  if (kind === 'trace') return createTrace(host, document, options);
  if (kind === 'profile') return createFlame(host, document, options);
  return createChart(host, document, options);
}
