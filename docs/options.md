---
description: Accepted values, defaults and interface-specific behavior for metric, trace and profile document options.
---

# Document options

Set these fields in a document's `options` object. Metrics use `ChartOptions`; traces and profiles use `EntityOptions`, both exported by `@scopedb/scopeview`.

For a headless view, update the complete document with `view.update(document)`. For a Web Component, set or update its document for plot settings. Use `chart.configure(ui)` for component UI separately; it preserves compatible document/view state and merges top-level UI fields, replacing nested objects and arrays. Unknown configuration keys are errors at both boundaries.

Theme, host size and headless factory options are separate: see [styling](styling.md) and the [headless view options](headless.md#options-and-readings). Component UI is rejected inside documents and does not add headers, controls or detail panels to a headless view.

## Shared options

These fields are accepted by all three document families. Interaction settings apply to plots; HTML numeric values have no plot input.

| Option        | Accepted values and default                           | Behavior                                                                                                                                                  |
| ------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interactive` | Boolean; defaults to `true`, except metric sparklines | Enables inspection and navigation input. `false` disables those actions; raw data access is controlled separately.                                        |
| `locale`      | Optional BCP 47 locale tag; defaults to `'en-US'`     | Applies one deterministic number-formatting locale across axes, tooltips, legends, donut centers, shares and scalar values instead of host OS defaults.   |

## Component UI

Pass these settings to a Web Component's `configure(ui)` method. They are not document options. For headless views, use factory options and host UI instead.

| Option             | Accepted values and default                                      | Behavior                                                                                                                                                     |
| ------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `axes`             | `'full'`, `'minimal'` or `'none'`; default `'full'` (`'none'` for sparklines) | Selects component ruler density. On metric sparklines, explicit `'minimal'` adds a compact 2-endpoint y-axis value domain with no x-axis, gridlines or baseline. |
| `tooltip`          | Boolean; default `true`                                          | Shows built-in floating readings. `false` keeps source callbacks/events available.                                                                           |
| `header`           | Boolean; default `true`                                          | Components show a supplied title/description. Empty captions and metric sparkline captions remain hidden. Headless hosts supply their own captions.          |
| `dataTable`        | Boolean; default `true`                                          | Components can open the raw data table. `false` removes that action.                                                                                         |
| `toolbar`          | Boolean or toolbar object; default enabled                       | Components show their toolbar when chart input is enabled. `false` hides built-in and slotted controls. See [toolbar configuration](#toolbar-configuration). |
| `dismissOnOutside` | Boolean; default `true`                                          | Components dismiss readings on outside pointer/focus input. `false` retains the reading. Headless views always dismiss on outside input.                     |
| `legend`           | Metrics only; boolean or `{ columns: [...] }`; default automatic | Controls the component legend. See [legends](#legends).                                                                                                      |
| `summary`          | Trace/profile only; boolean; default `true`                      | Shows node counts, trace coverage and relationship-warning counts when applicable.                                                                           |
| `inspector`        | Trace/profile only; boolean; default `true`                      | Shows pinned entity details below the controls. `false` preserves selection events.                                                                          |
| `search`           | Trace/profile only; boolean; default `true`                      | Shows the built-in toolbar filter input, match counter/share badge and previous/next match controls when interactive.                                        |

### Toolbar configuration

`toolbar` accepts `true`, `false`, or an object with these fields:

| Field         | Accepted values and default                                                                                 |
| ------------- | ----------------------------------------------------------------------------------------------------------- |
| `actions`     | An array of unique supported action names; omitted means all family actions. `[]` hides all action buttons. |
| `attribution` | Boolean; default `true`. Set `false` to hide the built-in attribution.                                      |

Metric actions are `inspect`, `toggle-data` and `show-all`. Trace/profile actions are `inspect`, `zoom-in`, `zoom-out`, `reset-view`, `toggle-collapse` and `toggle-data`. The standard toolbar retains its canonical action order. Filtering buttons does not disable keyboard shortcuts or programmatic actions; use `interactive` or `dataTable` for that. See [custom toolbars](api.md#custom-toolbar) for rendering controls in a host slot.

### Legends

`legend: true` requests series names; `false` hides the component legend. With no explicit setting, components show a names-only legend when there are at least two series, except in sparkline or non-interactive views. Aggregate numeric values have no plot legend. Sparkline and non-interactive component views keep the legend hidden even when requested.

For numeric summaries, use `{ columns: ['last', 'avg', 'sum', 'min', 'max'] }` with any 1–5 unique names in the desired column order. This form requires axis or distribution encoding and can show a single series. Arithmetic excludes NULL values. Configure these columns on the component; they are not accepted inside `document.options`.

## Metric options

These fields belong to metric documents, in addition to the shared options.

| Option          | Accepted values and default                                                   | Behavior                                                                                                                                                                                                    |
| --------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `labels`        | `'auto'` or `'none'`; omission uses the host's automatic policy               | `auto` fits optional labels for applicable families; `none` hides them. With no explicit value, small single-series headless category bars may show direct values; other optional labels are not forced on. |
| `presentation`  | `'full'` or `'sparkline'`; default `'full'`                                   | Selects the metric layout treatment. See [presentation](#presentation).                                                                                                                                     |
| `orientation`   | `'vertical'` or `'horizontal'`; default `'vertical'`                          | Horizontal bars require categorical `x`, one numeric `y` field and no series breakdown.                                                                                                                     |
| `stack`         | `true`, `false` or `'percent'`; bars stack unless `false`                     | `false` groups bars side by side or overlays areas; `'percent'` normalizes each positive stack to `0%–100%` while preserving exact source quantities in readings.                                           |
| `timeZone`      | Optional `'UTC'` or IANA time zone tag; default viewer local time zone        | Aligns temporal axis ticks, date captions, tooltips and discrete daily/monthly bucket centers to the specified time zone instead of the browser's local clock.                                              |
| `yAxis`         | Optional `{ scale?: 'linear' \| 'log' \| 'symlog', min?, max?, softMax? }`    | Selects linear, base-10 logarithmic (positive data) or symmetric-log value scaling and optional explicit numeric-string bounds (`softMax` guarantees a minimum upper bound without clipping spikes).        |
| `seriesOrder`   | Optional array of up to 64 series names; default natural order                | Pins listed series first in stack, bar-group and legend order; unlisted series retain their natural order.                                                                                                  |
| `seriesLimit`   | Optional `{ max: 1..50, otherLabel?: string }`; default unlimited             | Retains the top `max` grouped axis series by total magnitude and folds remaining series into a neutral `--color-chart-semantic-unknown` residual series (`'Other'` by default) pinned last.                 |
| `thresholds`    | Optional array of up to 16 `{ value, to?, label?, tone? }` entries            | Draws horizontal reference rules (or shaded bands when `to > value`) in `'info' \| 'warning' \| 'danger' \| 'success' \| 'neutral'` semantic tones with optional right-aligned labels.                      |
| `seriesMarks`   | Optional map from series name to `'bar' \| 'line' \| 'area'`                  | Overrides individual series marks on axis charts (for example, pairing left-axis request volume bars with a right-axis `y2` latency or error-rate line).                                                    |
| `compare`       | Optional array of up to 16 `{ field, baseline, label? }` entries              | Plots `baseline` as a dashed ghost curve aligned to `field`'s value axis and appends baseline readings plus signed deltas (`▲ +44.9%`, `▼ −12.0%`) to tooltips.                                             |
| `colors`        | A record from series/category name to a supported color; default no overrides | Accepts hex colors with 3, 4, 6 or 8 digits and palette tokens wrapped in `var(...)`. See [color assignment](#color-assignment).                                                                            |
| `colorStrategy` | `'auto'`, `'consistent'`, `'ranked'` or `'semantic'`; default `'auto'`        | Selects palette assignment. Explicit `colors` entries take precedence. See [color assignment](#color-assignment).                                                                                           |
| `colorScale`    | `'sequential'` or `'diverging'`; default `'sequential'` (or `'diverging'` when `midpoint` is set) | Selects the continuous color ramp for `heatmap` charts: a monotonic blue sequential scale or a colorblind-safe terracotta ↔ neutral ↔ teal diverging scale.                                    |
| `midpoint`      | Optional finite number; diverging `heatmap` only                              | Anchors the neutral midpoint of a diverging `heatmap` scale (for example, `50` for a 50% winrate baseline). Rejected when `colorScale: 'sequential'` is set explicitly.                                     |
| `lowSampleThreshold` | Optional finite non-negative number; `heatmap` with `sampleSize`         | Flags `heatmap` cells whose `sampleSize` is strictly below this threshold with a 45° diagonal hatch overlay and a `Partial data (n = … < …)` warning row in the tooltip.                                    |
| `values`        | An array of display policies; default no conversion                           | Applies at most one policy per numeric field. See [quantity formatting](#quantity-formatting).                                                                                                              |
| `annotations`   | An array of up to 500 time-series event markers; default none                 | Draws vertical lines (`kind: 'line'`, default) or point markers (`kind: 'point'`) on temporal axis charts with short collision-avoided labels and hover explanations (`description`).                       |
| `rowSparklines` | A record from category name to a `SparklineSpec` (`{ values, color?, label?, endpointDot? }`) or shorthand array of up to 500 numeric strings or `null`; default none | Renders an inline mini trend line beside each matching `top-list` row using the shared sparkline component (`-line` series identity color by default, `null` gap breaks, dashed empty baseline, optional `endpointDot`, and tooltip trend summary). Omitted automatically on narrow (< 280px) or sparkline views. |
| `rowLinks`      | A record from category name to a validated `http(s)://` URL or site-relative `/...` path; default none | Marks matching `top-list` rows with a `↗` indicator and activates navigation on click or Enter/Space (interceptable via headless `onNavigate` or cancelable `scope-navigate`). |
| `waterfallTotals` | Optional array of up to 64 step category names; `waterfall` charts | Anchors matching step rows to zero as subtotal/total pillars without requiring a separate `spec.encoding.kind` column. |
| `waterfallPolarity` | `'higher-is-better'`, `'lower-is-better'` or `'neutral'`; default `'higher-is-better'` | Controls semantic step colors on `waterfall` charts (for example, `'lower-is-better'` colors cost/latency reductions green and increases warm coral). |

### Annotations

Each `options.annotations` entry accepts:

| Field         | Type                                         | Behavior                                                                                                          |
| ------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `time`        | ISO timestamp string or safe epoch ms integer | Required event timestamp; entries outside the visible time domain are omitted.                                    |
| `endTime`     | Optional ISO timestamp string or epoch ms     | Optional interval end after `time`; draws a shaded vertical time-range band (such as a rollout or incident window). |
| `label`       | Optional string                              | Short regular-weight label drawn beside the marker in `--color-text-secondary` and used as the hover tooltip heading. |
| `description` | Optional string                              | Hover explanation shown in the tooltip body.                                                                      |
| `kind`        | `'line'` or `'point'`; default `'line'`      | Draws a vertical dashed rule or a circular point marker.                                                          |
| `value`       | Optional finite numeric string               | Y-axis anchor for `kind: 'point'`; omitted places the marker near the top of the plot.                            |
| `color`       | Optional hex color or ScopeView palette token | Overrides the default neutral `--color-chart-annotation` token using the same palette allowlist as `options.colors`. |

```ts
const options: ChartOptions<string> = {
  annotations: [
    { time: '2026-12-07T02:15:00Z', label: 'Deploy v1.4', description: 'Rollout completed' },
    { time: '2026-12-07T02:40:00Z', kind: 'point', value: '320', label: 'BKB used', color: 'var(--color-chart-semantic-error-line)' }
  ]
};
```

### Presentation

| Value       | Treatment                                                                                                                                                                  |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `full`      | Standard metric framing; full rulers when the host requests full axes.                                                                                                     |
| `sparkline` | Miniature framing without rulers or optional data labels by default. Metric components also hide captions and legends, and plot input is disabled unless `interactive: true` is supplied. Pass `axes: 'minimal'` on the component (`configure({ axes: 'minimal' })`) or headless view (`createChartView(host, { axes: 'minimal' })`) to display a compact 2-endpoint y-axis value domain without an x-axis, gridlines or baseline. |

The headless factory defaults `axes` to `'minimal'` for `full` charts and `'none'` for `sparkline` charts. Pass `axes: 'full'`, `'minimal'` or `'none'` explicitly when the surrounding application needs a different ruler treatment. Presentation never introduces curves, steps or inferred samples.

### Color assignment

| Strategy     | Assignment                                                                                                                                                                                                       |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auto`       | Uses semantic roles for recognized level, severity, status, HTTP, and gRPC status-code fields (falling back when observed values are non-semantic), or when observed category values reach semantic consensus; otherwise stable categorical colors, or the theme color for a single metric without a category. |
| `consistent` | Assigns categorical palette slots by stable source identity, probing linearly to avoid intra-chart collisions while keeping non-colliding identities consistent across charts.                                   |
| `ranked`     | Assigns categorical palette slots by descending source totals; ties use source identity. Changing totals can change the assigned slots.                                                                          |
| `semantic`   | Interprets category values as semantic roles, with unknown values using the neutral role. Without a category field, falls back to the theme color for a single metric or consistent colors for multiple metrics. |

Supported color tokens are `--color-chart-series-1` through `--color-chart-series-10` and `--color-chart-semantic-info`, `-success`, `-warning`, `-error`, `-critical`, `-debug`, `-trace` and `-unknown`. Each also accepts a `-line` suffix. For example, `colors: { api: 'var(--color-chart-series-1)' }` overrides that source's assignment. See [data colors](styling.md#data-colors) for changing palette tokens on a host.

### Quantity formatting

Each `values` entry accepts:

| Field      | Accepted values and default                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| `field`      | Required numeric field reference or unique field name. See [field references](data.md#fields-and-encodings). |
| `divisor`    | Finite positive integer string, such as `'1000'`. Mutually exclusive with `unitFamily`.                      |
| `unitFamily` | Auto-scaling semantic family: `'bytes-iec'`, `'bytes-si'`, `'duration-ns'`, `'duration-ms'`, `'duration-s'`, `'percent'`, `'percent-ratio'`, `'currency-usd'`, or `'rate'`. |
| `unit`       | Optional string appended to formatted readings when `divisor` is used.                                       |
| `decimals`   | Integer from 0 to 8; default 2 when `divisor` is supplied, or up to 2 significant decimals for `unitFamily`. |

Division changes plotted quantities as well as displayed values. Original source strings remain available. Omitting `values` retains the default source-reading formatter.

```ts
import type { ChartOptions } from '@scopedb/scopeview';

export const options: ChartOptions<string> = {
  labels: 'auto',
  presentation: 'full',
  values: [{ field: 'latency', divisor: '1000', unit: 's', decimals: 3 }]
};
```

Assign this object to a compatible document with a numeric `latency` field. Options do not fetch data, sort returned rows or change source identity.

## Trace and profile options

These fields belong to trace/profile documents, in addition to the shared options.

| Option             | Accepted values and default                          | Behavior                                                                                                                                          |
| ------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rowHeight`        | A finite number from 18 to 64 CSS pixels; default 24 | Preferred hierarchy row height. Fitted depth-packed reports may compress rows; waterfall rows always preserve readable height and virtualize.     |
| `minimap`          | `'auto'`, `true` or `false`; default `'auto'`        | Displays a 64-bucket density + error overview strip above the plot (automatically when horizontally zoomed in, always when `true`, hidden when `false`). |
| `layout`           | Trace only; `'lanes'` or `'waterfall'`; default `'lanes'` | `'lanes'` packs non-overlapping spans horizontally by tree depth; `'waterfall'` renders a parent-child DFS row per span with a left tree column, service badges and clickable disclosure chevrons. |
| `showCriticalPath` | Trace only; boolean; default `true` in `'waterfall'` | Highlights spans on the `bigint` latency-determining critical path and adds a `Critical path` inspection row.                                     |
| `showSelfTime`     | Trace only; boolean; default `true` in `'waterfall'` | Distinguishes active uncovered self-time execution slices from child-wait regions inside parent span bars.                                        |
| `colorBy` (trace)  | `'service'`, `'status'` or `'selfTime'`; default `'service'` | Colors trace spans by service identity (with error override), semantic status, or uncovered self-time hotspot intensity.                          |
| `orientation`      | Profile only; `'icicle'` or `'flame'`; default `'icicle'` | `'icicle'` places root frames at the top growing downward; `'flame'` places root frames at the bottom growing upward.                             |
| `sort`             | Profile only; `'input'` or `'heavy'`; default `'input'` | `'heavy'` orders sibling frames descending by inclusive weight (Left-Heavy layout).                                                               |
| `mergeSiblings`    | Profile only; boolean; default `false`               | Merges sibling frames under the same parent sharing `(name, file, line)` before layout.                                                           |
| `colorBy` (profile)| `'auto'`, `'package'`, `'name'`, `'self'` or `'diff'`; default `'auto'` | `'auto'` uses `'diff'` when baseline weights exist and module/directory `'package'` grouping otherwise; `'self'` highlights CPU/memory self-weight hotspots. |

Use [trace documents](data.md#trace-documents) and [profile documents](data.md#profile-documents) for their source schemas. Persistence, linked views and controlled ranges are described in [view state and coordination](view-state.md).
