import { identifyScatter } from '../families/metrics/identity.js';
import { ABSENCE_EMPTY } from '../data/absence.js';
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
  const scatterId = options.scatterId;
  compiled = identifyScatter(compiled, scatterId);
  let inner: ChartView;
  let disposed = false;
  let revision = 0;
  let theme = options.theme ?? 'light';
  let loading = options.loading === true;
  let refreshing = options.refreshing === true;
  let error: string | null = options.error ? options.error : null;
  let rendered = compiled;
  const mount = () => {
    if (renderAggregate && compiled.config.mapping.kind === 'aggregate')
      return renderAggregate(host, compiled, { theme });
    const view = new View(
      host,
      { ...options, theme, loading, refreshing, error },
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
    view.status(compiled.document.data.rows.length || hasTimeGapFrame ? null : ABSENCE_EMPTY);
    view.changed();
    return view;
  };
  inner = mount();
  const handle: ChartView = {
    update(document, options) {
      if (disposed) throw new Error('This chart has been disposed.');
      const next = identifyScatter(compile(document), scatterId);
      replace(next, layout, options?.preserveViewState === true);
    },
    get theme() {
      return theme;
    },
    set theme(value) {
      inner.theme = value;
      theme = inner.theme;
    },
    get loading() {
      return inner instanceof View ? inner.loading : loading;
    },
    set loading(value) {
      loading = Boolean(value);
      if (inner instanceof View) inner.loading = loading;
    },
    get refreshing() {
      return inner instanceof View ? inner.refreshing : refreshing;
    },
    set refreshing(value) {
      refreshing = Boolean(value);
      if (inner instanceof View) inner.refreshing = refreshing;
    },
    get error() {
      return inner instanceof View ? inner.error : error;
    },
    set error(value) {
      error = value === null || value === '' ? null : String(value);
      if (inner instanceof View) inner.error = error;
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
    if (binding) interactionHosts.set(handle, { ...binding, chart: () => compiled });
    else interactionHosts.delete(handle);
  }
  function replace(next: CompiledChart, nextLayout: MetricLayout = layout, preserve = false) {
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
        view.status(compiled.document.data.rows.length || hasTimeGapFrame ? null : ABSENCE_EMPTY);
        if (disposed || current !== revision) return;
        // Hidden series reset with a new snapshot unless the host keeps compatible names.
        const { session } = view.runtime;
        const names = new Set(preserve ? next.series.map((series) => series.name) : []);
        session.setHidden([...session.hidden].filter((name) => names.has(name)));
        view.changed();
      } else inner.update(compiled);
    }
  }
  bind();
  return { view: handle, replace };
}
