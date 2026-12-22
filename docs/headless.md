---
description: Factory imports, lifecycle methods, options and interactions for headless chart views.
---

# Headless API

For multiple nodes sharing data, see the [View API](view-api.md). This page covers the lifecycle of individual charts.

A headless view owns a chart inside your element. It includes Canvas drawing, resizing, light/dark tokens and compact readings. Your application supplies titles, controls, loading indicators and selected-source details.

## Import a factory

Every path below is relative to `@scopedb/scopeview`.

| Entry          | Export                | Accepted input                                                      |
| -------------- | --------------------- | ------------------------------------------------------------------- |
| `/chart`       | `createChart`         | Default metric entry: every layout, including HTML aggregate values |
| `/chart/table` | `createTable`         | Multi-column summary tables with bars, trends, links and sorting    |
| `/trace`       | `createTrace`         | Trace documents                                                     |
| `/flame`       | `createFlame`         | Profile documents                                                   |
| `/headless`    | `createVisualization` | Any document family, synchronously                                  |
| `/report`      | `createReport`        | Any document family, with asynchronous layout loading               |
| `/scalar`      | `createScalar`        | A numeric value or list of values                                   |
| `/infer`       | `inferChartSpec`      | DOM-free database result normalization and chart spec inference     |
| `/svg`         | `renderDocumentToSvg` | DOM-free standalone SVG rendering for Node, Workers, SSR and CLI    |

Start with `/chart` for metrics. Changing a vertical bar to horizontal or switching another metric layout uses the same view and import. `/report` loads layouts as needed.

For bundle optimization with a fixed set of layouts, use `/chart/axis` (line, area, vertical bar), `/chart/scatter`, `/chart/donut` (`pie`), `/chart/top-list` (top lists and horizontal bars), `/chart/treemap`, `/chart/heatmap` or `/chart/waterfall`. These narrower entries reject unsupported layouts on mount and update.

All factories take `(host, input, options?)`. Imports can be resolved without a browser; call the factories only after a real `HTMLElement` exists.

## View lifecycle

Synchronous factories return a `ChartView`:

| Member          | Behavior                                                                    |
| --------------- | --------------------------------------------------------------------------- |
| `update(input, options?)` | Validate and replace data within the mounted family (`{ preserveViewState: true }` retains compatible hidden series and pinned selection) |
| `theme`         | Read or replace a mode shortcut or strict [theme object](styling.md#themes) |
| `loading`       | Toggle the built-in shimmer loading state (`Loading chart…`)                |
| `error`         | Display or clear an error alert (`role="alert"`) in `--color-text-danger`   |
| `refresh()`     | Re-read host tokens and refresh rendering                                   |
| `dispose()`     | Release the view's DOM, observers and listeners; safe to repeat             |

The view appends an owned child and leaves other host children alone. Invalid updates preserve the previous chart. Calling `update` after disposal throws. Changing from metrics to trace or profile requires disposing and mounting another view; a generic dispatcher chooses the family only at mount time.

Keep the input document in application state. A headless view does not expose component properties such as `document`, `configure` or `viewState`.

## Options and readings

| Option                              | Default     | Behavior                                                                        |
| ----------------------------------- | ----------- | ------------------------------------------------------------------------------- |
| `theme`                             | `'light'`   | Mode shortcut or theme object; `system` follows the OS preference               |
| `axes`                              | `'minimal'` | Sparse rulers; use `'full'` or `'none'` when needed                             |
| `tooltip`                           | `true`      | Show the built-in reading                                                       |
| `loading`                           | `false`     | Mount in the built-in shimmer loading state (`Loading chart…`)                  |
| `error`                             | `null`      | Mount with an error alert message rendered in `--color-text-danger`             |
| `onInspect(target, context)`        | —           | Receive the transient reading and source context, or two `null` values          |
| `onSelect(target, context)`         | —           | Receive persistent selection and context after enabling interactions            |
| `onNavigate(href, target, context)` | —           | Intercept click or Enter/Space activation of a row declared in `options.rowLinks` |
| `onError(error)`                    | —           | Receive asynchronous rendering failures                                         |

A target contains `key`, original `sources` and `tooltip` rows. Metric sources are result rows; trace/profile sources are spans/frames. `tooltip: false` keeps inspection callbacks available. Invalid document errors throw at the API call rather than arriving through `onError`.

Hover, click and keyboard arrows inspect. Home/End jump to boundary targets; Escape dismisses. Default views leave page scrolling alone. Trace/profile plots fit all depths; small marks retain exact keyboard readings even when their labels cannot fit.

`document.options.interactive: false` disables chart input. Pass `tooltip: false` in the factory options to hide the reading while retaining callbacks. Titles, legends and controls are host UI; Web Components configure them through `configure()`. They are not accepted in document options. Unknown factory or document settings throw with their path before mounting. [Styling](styling.md) covers height, fonts and inherited tokens. The [options reference](options.md) separates document settings from component UI.

## Inspect source context

Both callbacks receive a second argument with exact source context, or `null`. Metric factories infer `MetricInspectionContext`, `createTrace` infers `TraceInspectionContext`, and `createFlame` infers `ProfileInspectionContext`; mixed-family factories use the `InspectionContext` union. Each factory entry and the package root export their corresponding context types.

The context is JSON-serializable and identifies the captured document with `version: 1`, `kind`, `key`, an opaque `snapshotId`, and its optional title and description. Source objects are detached copies of the painted snapshot, so retaining or mutating a context does not affect subsequent updates.

```ts
const chart = createChart(host, requests, {
  onInspect(target, context) {
    if (!target || !context) return;
    console.log(context.snapshotId, context.rowIndices, context.rows);
    console.log(context.fields, context.spec, context.series);
  },
  onSelect(_target, context) {
    console.log('Selected source:', context);
  }
});
```

| Context kind | Exact source and context                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `metric`     | Raw `rows`, zero-based `rowIndices`, ordered `fields`, normalized `spec`, inspected `series`, supplied `semantics` and value display rules |
| `trace`      | Raw `span`, supplied `ancestors` ordered root to parent, exact `durationNs` string and trace `coverage`                                    |
| `profile`    | Raw `frame`, supplied `ancestors`, `unit`, exact inclusive `totalWeight` and `profileTotalWeight` strings                                  |

Metric timestamps and numeric cells retain the supplied strings, including sub-millisecond timestamps, large integers and decimal precision. NULL and zero remain distinct. Use fields and the normalized spec to identify time, value and series roles, including duplicate field names. A metric target can include several source rows at the same time; `series` identifies the inspected series when the pointer identifies one, and is `null` for a whole-target reading. Profile `frame.selfWeight` is the raw self weight; `totalWeight` includes supplied descendants. Missing hierarchy parents are not invented.

`snapshotId` remains stable across inspection, selection, resizing, themes and visibility changes for one compiled document, and changes when data is replaced. A compatible persistent selection reconciles to the replacement and reports the new `snapshotId` and values; clearing or dismissing a reading or selection reports `null` for both arguments. The [headless example](../examples/headless.html) displays the callback's JSON beside each family.

### Scatter selection across updates

For a scatter chart, pass `{ scatterId: 'service' }` to the view factory only if that field uniquely identifies a point across snapshots of the same dataset. Use `enableInteractions(view)` to enable persistent selection. Supply a unique field name with nonempty, distinct raw values in every row. Invalid IDs reject the update before replacing the displayed data. Without this option a pin survives layout changes but clears on document replacement. Treat keys as opaque. Mount a fresh view when changing datasets.

## Load layouts on demand

`createReport` returns `Promise<ReportView>`. Its `update` method also returns a Promise:

```ts
import { createReport } from '@scopedb/scopeview/report';
import { requests } from './chart.js';

const host = document.querySelector<HTMLElement>('#chart')!;
const controller = new AbortController();
const chart = await createReport(host, requests, {
  theme: 'system',
  signal: controller.signal
});

await chart.update({ ...requests, spec: { ...requests.spec, visualization: 'area' } });

// When this section is removed:
controller.abort();
chart.dispose();
```

Abort a pending mount if its host is removed. The signal prevents mounting after an import finishes; it does not cancel the module download or dispose an already mounted view. After mounting, use `dispose()`.

Metric updates validate before loading. During a download, the previous figure stays available. The latest valid update wins; an older successful update resolves without applying. Invalid input or failed loading rejects without replacing the current figure. Disposing during an update prevents mounting and rejects it with `AbortError`. Handle rejections in the application, including an intentionally aborted mount.

The loader and downloaded layouts share ESM chunks, so only the requested family and metric layout are loaded on demand.

## Enable selection and navigation

```ts
import { createChart } from '@scopedb/scopeview/chart';
import { requests } from './chart.js';

const chart = createChart(document.querySelector<HTMLElement>('#chart')!, requests, {
  onSelect: (target) => console.log(target?.sources ?? [])
});
const { enableInteractions } = await import('@scopedb/scopeview/interactions');
const disable = enableInteractions(chart);

// Return to transient readings:
disable();
chart.dispose();
```

The add-on enables click/Enter selection with neutral emphasis. Another source remains hoverable. Trace/profile views also gain drag pan, scrolling, Ctrl/Command-wheel zoom, double-click zoom-to-node, waterfall tree disclosure chevron clicks, minimap overview scrubbing, `+`/`-`, `0` to reset, Shift+arrows to pan and PageUp/PageDown to scroll. `@scopedb/scopeview/interactions` also exports `enableRangeSelection(view, binding)` for headless bucket-snapped time brushing, `enableChartLinks(view, group, options)` for zero-boilerplate multi-chart cursor projection and live `onLinkedInspect` dashboard readouts, `setHiddenSeries` / `getHiddenSeries` / `toggleSeriesVisibility` / `getSeriesSummaries` for custom host legends, and `setHierarchySearch` / `getHierarchySearch` / `zoomHierarchyToNode` / `toggleHierarchyCollapse` / `setHierarchyCollapsed` / `getHierarchyCollapsed` / `setHierarchyViewport` / `getHierarchyViewport` for headless trace and flame control.

Disabling clears selection and restores the fitted report. Disposing the chart also releases the add-on. It works with ESM plot views, not scalars or the standalone script. Switching an aggregate metric view to a plot creates a new inner view; enable interactions again after that transition. The add-on supplies input behavior, not controls or panels.

## Render HTML values

```ts
import { createScalar } from '@scopedb/scopeview/scalar';

const value = createScalar(document.querySelector<HTMLElement>('#chart')!, [
  {
    label: 'Requests',
    value: '9007199254740993',
    delta: { value: '0.124', format: 'percent', label: 'vs prev 1h', polarity: 'higher-is-better' },
    sparkline: { values: ['820', '910', null, '1080', '1234'] }
  },
  { label: 'Errors', value: '0' },
  { label: 'Unavailable', value: null }
], { theme: 'system' });

value.update({
  label: 'Elapsed',
  value: '1500',
  display: { divisor: '1000', unit: 's', decimals: 2 },
  delta: { value: '-18', display: { divisor: '1', unit: 'ms', decimals: 0 }, label: 'vs prev 1h', polarity: 'lower-is-better' }
});
```

`ScalarInput` is one `ScalarValue` or an array. Values are numeric strings or `null`, with optional `label`, `display`, `delta` and `sparkline`. Zero shows `0`, missing values show `NULL`, and an empty array shows “No data”. Factory options accept `theme` and an optional BCP 47 `locale` (default `'en-US'`). The result uses the same lifecycle and ignores plot height.

| Optional field | Shape                                                                                                                                                                                                    | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `delta`        | `{ value: string \| null; format?: 'number' \| 'percent'; display?: Omit<QuantityDisplay, 'field'>; label?: string; direction?: 'up' \| 'down' \| 'flat'; polarity?: 'higher-is-better' \| 'lower-is-better' \| 'neutral' }` | Displays a period-over-period numeric change below the primary value, formatted through ScopeView's number grammar (real U+2212 `−` minus, locale grouping, and 1-decimal percentage shares when `format: 'percent'`) with explicit `▲` / `▼` direction glyphs (never color alone). Numeric deltas inherit the parent `display` unless `delta.display` overrides it. `null` renders `—`. `direction` is inferred from numeric sign when omitted; `polarity` defaults to `'neutral'` and derives `--color-chart-outcome-{good,bad,neutral}` colors. |
| `sparkline`    | `SparklineSpec` (`{ values: readonly (string \| null)[]; color?: string; label?: string; endpointDot?: boolean }`)                                                                                       | Renders an inline SVG trend line without Canvas using the same shared sparkline geometry and tokens as `top-list` row sparklines. Straight segments break at `null` gaps, empty/all-null series draw a dashed `--color-border` placeholder, isolated samples (and the final observation when `endpointDot: true`) draw 2px dots, and `color` defaults to `--color-chart-series-1-line` (accepting hex colors or ScopeView `-line` palette tokens, never KPI outcome good/bad tokens). `<svg role="img">` uses `label` or an automatic summary such as `trend, 14 points, last 1,234`. |

The `/scalar` entry excludes Canvas and the metric compiler. Aggregate documents rendered through `/chart` or `/report` also use HTML but still validate their field mappings.

## Standalone script

The package includes `dist/scopeview.js`. Load it as a classic script to obtain `ScopeView.createChart`, `createTrace`, `createFlame`, `createScalar` and `createVisualization`. It is self-contained and uses the same view lifecycle. ESM-only features such as `/report`, `/interactions` and component registration require their own entries. See [HTML export](embedding.md) for embedding a document with that runtime.

## Live example

This view uses the headless API. Hover, click or focus the chart to inspect its original values. The family picker belongs to this documentation host.

<HeadlessDemo />

## Next steps

- [Frameworks](frameworks.md): connect mounting, updates and disposal to a client lifecycle.
- [Styling](styling.md): set chart size, follow your application's theme and customize tokens.
- [Web Component API](api.md): add built-in controls and persistent detail panels.
