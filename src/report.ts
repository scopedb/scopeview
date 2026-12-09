import type { ViewOptions } from './views/view.js';
import type { ReportView } from './views/host.js';
import type { MetricLayoutKind } from './families/metrics/layout-kind.js';
import type { MetricLayout } from './families/metrics/layout-common.js';

export type { ChartView, ChartTheme, ThemeConfig, ThemeMode, ViewOptions } from './views/view.js';
export type {
  InspectionContext,
  HierarchyInspectionContext,
  MetricInspectionContext,
  TraceInspectionContext,
  ProfileInspectionContext
} from './core/inspection-context.js';
export type { ReportView } from './views/host.js';
export interface ReportOptions extends ViewOptions<unknown> {
  /** Cancel mounting if the report section is removed while its module loads. */
  signal?: AbortSignal;
}

function layoutHint(document: unknown): MetricLayoutKind | null {
  if (!document || typeof document !== 'object') return null;
  const spec = (document as { spec?: unknown }).spec;
  const vis =
    spec && typeof spec === 'object'
      ? (spec as { visualization?: unknown }).visualization
      : undefined;
  const opts = (document as { options?: unknown }).options;
  const orient =
    opts && typeof opts === 'object' ? (opts as { orientation?: unknown }).orientation : undefined;
  if (vis === 'scatter') return 'scatter';
  if (vis === 'pie') return 'donut';
  if (vis === 'treemap') return 'treemap';
  if (vis === 'heatmap') return 'heatmap';
  if (vis === 'waterfall') return 'waterfall';
  if (vis === 'top-list' || (vis === 'bar' && orient === 'horizontal')) return 'top-list';
  if (vis === 'big-number') return 'aggregate';
  if (vis === 'line' || vis === 'area' || vis === 'bar') return 'axis';
  return null;
}

function loadLayout(kind: Exclude<MetricLayoutKind, 'aggregate'>): Promise<MetricLayout> {
  switch (kind) {
    case 'axis':
      return import('./families/metrics/layout-axis.js').then((m) => m.layoutAxis);
    case 'scatter':
      return import('./families/metrics/layout-scatter.js').then((m) => m.layoutScatter);
    case 'donut':
      return import('./families/metrics/layout-donut.js').then((m) => m.layoutDonut);
    case 'top-list':
      return import('./families/metrics/layout-top-list.js').then((m) => m.layoutTopList);
    case 'treemap':
      return import('./families/metrics/layout-treemap.js').then((m) => m.layoutTreemap);
    case 'heatmap':
      return import('./families/metrics/layout-heatmap.js').then((m) => m.layoutHeatmap);
    case 'waterfall':
      return import('./families/metrics/layout-waterfall.js').then((m) => m.layoutWaterfall);
  }
}

/** Load this figure's family and metric layout in one hop. Readings are ready with the first paint. */
export async function createReport(
  host: HTMLElement,
  document: unknown,
  options: ReportOptions = {}
): Promise<ReportView> {
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new TypeError('Expected report options.');
  const { signal, ...viewOptions } = options;
  signal?.throwIfAborted();
  const kind =
    document && typeof document === 'object' && 'kind' in document ? document.kind : undefined;
  let view: ReportView;
  if (kind === 'trace') {
    const { createTrace } = await import('./trace.js');
    signal?.throwIfAborted();
    view = createTrace(host, document, viewOptions) as ReportView;
  } else if (kind === 'profile') {
    const { createFlame } = await import('./flame.js');
    signal?.throwIfAborted();
    view = createFlame(host, document, viewOptions) as ReportView;
  } else {
    const hint = layoutHint(document);
    // Speculative preload must not abort createReport if the hint guesses wrong or fails transiently.
    const preloaded =
      hint && hint !== 'aggregate'
        ? loadLayout(hint).catch(() => undefined)
        : Promise.resolve(undefined);
    const [{ createReportChart }, layout] = await Promise.all([
      import('./views/report-chart.js'),
      preloaded
    ]);
    signal?.throwIfAborted();
    view = await createReportChart(
      host,
      document,
      loadLayout,
      viewOptions,
      signal,
      hint && hint !== 'aggregate' && layout ? { kind: hint, layout } : undefined
    );
  }
  const update = view.update.bind(view);
  return Object.assign(view, {
    async update(document: unknown) {
      await update(document);
    }
  });
}
