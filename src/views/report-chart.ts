import { identifyScatter } from '../families/metrics/identity.js';
import { compileChart, type CompiledChart } from '../families/metrics/document.js';
import { metricLayoutKind, type MetricLayoutKind } from '../families/metrics/layout-kind.js';
import { layoutEmpty, type MetricLayout } from '../families/metrics/layout-common.js';
import type { ResultRow } from '../data/result.js';
import type { MetricInspectionContext } from '../core/inspection-context.js';
import { createMetric } from './metric.js';
import { aggregateView } from './scalar.js';
import type { ViewOptions } from './view.js';
import type { ReportView } from './host.js';

export type MetricLayoutLoader = (
  kind: Exclude<MetricLayoutKind, 'aggregate'>
) => Promise<MetricLayout>;

async function resolveLayout(
  compiled: CompiledChart,
  loadLayout: MetricLayoutLoader,
  preloaded?: { kind: Exclude<MetricLayoutKind, 'aggregate'>; layout: MetricLayout }
): Promise<MetricLayout> {
  const kind = metricLayoutKind(compiled);
  if (kind === 'aggregate') return layoutEmpty;
  if (preloaded && preloaded.kind === kind) return preloaded.layout;
  return loadLayout(kind);
}

export async function createReportChart(
  host: HTMLElement,
  document: unknown,
  loadLayout: MetricLayoutLoader,
  options: ViewOptions<ResultRow, MetricInspectionContext> = {},
  signal?: AbortSignal,
  preloaded?: { kind: Exclude<MetricLayoutKind, 'aggregate'>; layout: MetricLayout }
): Promise<ReportView> {
  const scatterId = options.scatterId;
  const compiled = compileChart(document);
  const layout = await resolveLayout(compiled, loadLayout, preloaded);
  signal?.throwIfAborted();
  const { view, replace } = createMetric(
    host,
    compiled,
    layout,
    compileChart,
    options,
    aggregateView
  );
  let revision = 0;
  let disposed = false;
  const dispose = view.dispose.bind(view);
  return Object.assign(view, {
    async update(document: unknown) {
      if (disposed) throw new Error('This chart has been disposed.');
      // Validate and snapshot before yielding; a failed update leaves the current figure intact.
      const next = identifyScatter(compileChart(document), scatterId);
      const current = ++revision;
      const layout = await resolveLayout(next, loadLayout);
      if (disposed) throw new DOMException('This chart has been disposed.', 'AbortError');
      // An older download must not overwrite a newer document.
      if (current !== revision) return;
      replace(next, layout);
    },
    dispose() {
      disposed = true;
      revision++;
      dispose();
    }
  });
}
