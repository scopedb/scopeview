import { parseViewOptions } from './options.js';
import type { CompiledChart } from '../families/metrics/document.js';
import type { MetricLayout } from '../families/metrics/layout-common.js';
import type { ResultRow } from '../data/result.js';
import type { MetricInspectionContext } from '../core/inspection-context.js';
import type { aggregateView } from './scalar.js';
import { View, type ViewOptions, type ChartView } from './view.js';
import { interactionHosts } from './interactions.js';
import { metricInspectionContext } from '../families/metrics/inspection-context.js';
import tokens from '../theme/metric-tokens.css?inline';

/** Aggregate documents use HTML; plot documents instantiate the report Canvas runtime. */
export function createMetric(
  host: HTMLElement,
  compiled: CompiledChart,
  layout: MetricLayout,
  compile: (document: unknown) => CompiledChart,
  options: ViewOptions<ResultRow, MetricInspectionContext>,
  renderAggregate?: typeof aggregateView
) {
  options = parseViewOptions(options);
  let inner: ChartView;
  let disposed = false;
  let revision = 0;
  let theme = options.theme ?? 'light';
  let rendered = compiled;
  const mount = () => {
    if (renderAggregate && compiled.config.mapping.kind === 'aggregate')
      return renderAggregate(host, compiled, { theme });
    const view = new View(
      host,
      { ...options, theme },
      tokens,
      (width, height, measure, hidden) => {
        rendered = compiled;
        return layout(
          compiled,
          hidden,
          width,
          height,
          measure,
          options.axes ??
            (compiled.document.options?.presentation === 'sparkline' ? 'none' : 'minimal')
        );
      },
      {
        snapshot: () => rendered,
        contextFor: (target, series) => metricInspectionContext(rendered, target, series)
      }
    );
    const hasTimeGapFrame =
      compiled.axisModel?.kind === 'time-series' &&
      (compiled.axisModel.gapIntervals?.length ?? 0) > 0;
    view.status(compiled.document.data.rows.length || hasTimeGapFrame ? null : 'No data');
    view.changed();
    return view;
  };
  inner = mount();
  const handle: ChartView = {
    update(document) {
      if (disposed) throw new Error('This chart has been disposed.');
      const next = compile(document);
      replace(next);
    },
    get theme() {
      return theme;
    },
    set theme(value) {
      inner.theme = value;
      theme = inner.theme;
    },
    refresh: () => inner.refresh(),
    dispose() {
      disposed = true;
      revision++;
      inner.dispose();
      interactionHosts.delete(handle);
    }
  };
  function bind() {
    const binding = interactionHosts.get(inner);
    if (binding) interactionHosts.set(handle, binding);
    else interactionHosts.delete(handle);
  }
  function replace(next: CompiledChart, nextLayout: MetricLayout = layout) {
    if (disposed) throw new Error('This chart has been disposed.');
    const current = ++revision;
    layout = nextLayout;
    const aggregate = next.config.mapping.kind === 'aggregate';
    if (aggregate !== (compiled.config.mapping.kind === 'aggregate')) {
      if (inner instanceof View) inner.clearInspection();
      if (disposed || current !== revision) return;
      inner.dispose();
      compiled = next;
      inner = mount();
      bind();
    } else {
      compiled = next;
      if (inner instanceof View) {
        const view = inner;
        const hasTimeGapFrame =
          compiled.axisModel?.kind === 'time-series' &&
          (compiled.axisModel.gapIntervals?.length ?? 0) > 0;
        view.status(compiled.document.data.rows.length || hasTimeGapFrame ? null : 'No data');
        if (disposed || current !== revision) return;
        view.changed();
      } else inner.update(compiled);
    }
  }
  bind();
  return { view: handle, replace };
}
