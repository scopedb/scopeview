---
title: Metric charts
description: Tabular charts with the optional scope-chart component.
pageClass: component-page
---

# Metric charts

`<scope-chart>` adds controls, a legend, raw data and persistent readings to metric charts. Use a [headless factory](headless.md) when your application already supplies those surfaces.

<ChartDemo component="chart" show-code />

## Copy the example

Follow [Run an example](examples.md#run-an-example) for project setup and the development server. Save this example's three files beside each other. **index.html** mounts the component and toolbar, **chart.js** configures the chart, and **data.json** contains its rows.

Replace field definitions and rows together, keeping every row in field order. Update the encoding's field names to match. Values are strings or `null`; row count is `rows.length`. The [data format](data.md#metric-documents) lists all encodings and limits.

## Configure display

Set plot options in the document. Set component UI with `configure()`:

```ts
import type { ScopeChartElement } from '@scopedb/scopeview/element';

export function configureChart(chart: ScopeChartElement) {
  const document = chart.document!;
  chart.updateDocument({ ...document, options: { ...document.options, labels: 'auto' } },
    { preserveViewState: true });
  chart.configure({
    legend: true
  });
}
```

Axis and distribution documents can also show numeric legend summaries. Use this only with line, area, bar, donut, treemap or top-list documents; scatter, heatmap (which renders its own continuous gradient legend bar) and aggregate values do not accept summary columns:

```ts
import type { ScopeChartElement } from '@scopedb/scopeview/element';

export function configureSummary(chart: ScopeChartElement) {
  chart.configure({ legend: { columns: ['last', 'avg', 'max'] } });
}
```

Use `legend: true` for names, or `false` to hide it. `stack` controls bars/areas, `locale` sets a deterministic BCP 47 number-formatting locale (default `'en-US'`), and heatmap documents accept `colorScale` (`'sequential' | 'diverging'`), `midpoint`, and `lowSampleThreshold`. Set `orientation: 'horizontal'` on a category bar with one measure and no breakdown to obtain horizontal rows, or add `rowSparklines` and `rowLinks` on `top-list` documents for inline trend lines and navigable rows. Source values and original field mappings remain available in the document. The [metric options reference](options.md#metric-options) lists all accepted values and defaults.

## Updates, states, and selection

Set `document` to reset the view. Use `updateDocument(input, { preserveViewState: true })` when refreshing the same source. `loading` and `error` share the same shimmer (`Loading chart…`), `--color-text-danger` alert (`role="alert"`), and unified `No data` empty copy as headless views. `scope-inspect` and `scope-select` carry copied `rows`, `rowIndices`, the target key and `Pinned` state; temporal targets may also expose time information. Clicking or pressing Enter/Space on a `top-list` row with `options.rowLinks` dispatches a cancelable `scope-navigate` event with `{ kind, key, href, rowIndices, rows, context }`.

Use the example's **Options** controls to try disclosure settings; its copyable source updates with the preview. See [component API](api.md) for custom toolbars and events, and [styling](styling.md) for theme, height and fonts.
