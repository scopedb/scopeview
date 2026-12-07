# Changelog

All significant changes to ScopeView are documented in this file.

## Unreleased

### New features

- Add optional `delta` (`value`, `format`, `display`, `label`, `direction`, `polarity`) with library-formatted numeric/percent values, explicit `▲`/`▼` direction glyphs, dedicated `--color-chart-outcome-{good,bad,neutral}` tokens, and Canvas-free inline SVG `sparkline` (`SparklineSpec`: `values`, `color`, `label`, `endpointDot`) fields to `ScalarValue` in `createScalar` for composite KPI cards with explicit gap breaks, series-identity `-line` coloring (never KPI outcome good/bad color), and accessible `<svg role="img">` summaries.
- Add optional `locale` (BCP 47 tag, defaulting to `'en-US'`) on `ChartOptions`, `EntityOptions` and `createScalar` options for deterministic number formatting across host locales.
- Add optional `semantics.time.gapIntervals` (`{ start, end, label? }[]`) on both point and bucket time-series documents to render shaded missing-data bands with labels, break lines/areas and partially overlapping buckets cleanly across gaps, layer gaps above `completeThrough` partial shading, and show the gap label on hover instead of snapping to adjacent data points.
- Add optional `options.annotations` (`time`, `label`, `description`, `kind: 'line' | 'point'`, `value`, `color`) on temporal axis charts for vertical event rules and point markers with collision-avoided inline labels, hover explanations, and a neutral `--color-chart-annotation` default.
- Add optional `options.rowSparklines` (accepting unified `SparklineSpec` objects or shorthand arrays) and `options.rowLinks` on `top-list` charts for per-row inline mini trend lines sharing the exact sparkline geometry, `-line` identity paint, dashed empty baseline, optional `endpointDot`, and trend summary with KPI scalars, plus validated `http(s)://` or site-relative `/...` row links activated on click or Enter/Space via headless `onNavigate` or cancelable Web Component `scope-navigate` events.

- Add optional `loading` and `error` state properties on headless `ChartView` instances (and `ViewOptions`) so headless metric, trace and profile views render the same shimmer loading indicator (`Loading chart…`), real error messages in `--color-text-danger` (`role="alert"`), and unified `No data` empty copy as Web Components.

### Improvements

- Unify absence grammar across all formatters, charts, headless views and Web Components: map non-finite values (`NaN`, `±Infinity`) cleanly to `—` instead of leaking raw `NaN`/`Infinity` strings, keep standalone zero (`0`) distinct from unit/decimal zero (`0.0 ms`, `0.0%`), SQL `NULL`, and missing `—`, render declared time-series gaps with 45° diagonal hatching (`--color-chart-absence-hatch`), `text-primary`-derived absence tokens (`--color-chart-absence-{gap,hatch,border,partial,omitted}`), unified dash tokens (`--scope-chart-dash-{absence,context,series,guide}`), and default `Missing data` label (distinct from empty-state `No data`), render omitted bucket overhangs with dashed outlines, render `top-list` NULL value labels as muted `—` without coercing to zero, and provide human-readable `missing` / `SQL NULL` ARIA labels for screen readers.
- Separate color roles across tokens and enforce WCAG 2.1 AA contrast across both light and dark themes: give `--color-chart-semantic-info` and `--color-chart-semantic-info-line` a dedicated cyan hue (`#0891b2` / `#22b3d4` fill, `#04718d` / `#58d4f0` line) distinct from both `--color-chart-series-1` blue and `--color-chart-series-2` teal, unify `--color-text-danger` as an alias of `--color-chart-semantic-error-line` so error marks and danger text share one canonical error role, introduce dedicated `--color-chart-outcome-{good,bad,neutral}` tokens for KPI deltas, and retune light `series-4` (`#bc8712`), `semantic-trace` (`#8493a3`), `text-brand` (`#0563bd`), `text-secondary`/`text-tertiary`, and dark `semantic-critical` (`#e65c78` / `#ff91a8`) so every fill clears `>= 3.0:1`, every text/outcome/`-line` role clears `>= 4.5:1`, and `critical` stays at least as salient as `error` in both themes.
- Unify number formatting across all chart families, axes, tooltips, legends, donut centers, profile shares and HTML scalars: use real Unicode minus (`−`, U+2212) on all negative numbers, normalize `-0` to unsigned zero, enforce a deterministic `'en-US'` default locale, start compact `K` notation at `1e3` without trailing `.0`, align share precision to 1 decimal place across donut, treemap, profile and percent KPI deltas, apply `options.values` unit formatting to donut centers, use an en dash (`–`) in `formatTimeRange`, and enable tabular figures (`tnum`) in bundled Inter `@font-face` and donut centers.
- Fixed-type chart entries omit the HTML renderer used for aggregate values, reducing the JavaScript loaded by chart-only consumers.
- Flatten `@scopedb/scopeview/report` dynamic loading from a chained waterfall into one parallel hop (at most 8 dynamic split chunks, zero nested dynamic imports) and consolidate direct `dist/` ESM subpath bundles so every public ESM subpath fetches at most 3 static files without a bundler.
- Optimize multi-chart dashboard redraws and live streaming updates via a shared cooperative rAF batch scheduler, cross-chart CSS color caching, zero-allocation timestamp parsing, selective resize/theme invalidation, and `IntersectionObserver` off-screen pixel deferral (models, `aria-label`, and `onRender` remain up to date off-screen; `beforeprint` and wrapped `toDataURL` / `toBlob` methods on the chart `<canvas>` flush deferred pixels before printing or exporting).
- Expand automatic `colorStrategy: 'auto'` semantic palette matching to recognize OpenTelemetry, HTTP, and gRPC status/severity fields (`severity_text`, `http.response.status_code`, `rpc.grpc.status_code` numeric and named codes, `INFO1..4`–`FATAL1..4`, `STATUS_CODE_*`, `1xx`–`5xx`), infer semantic palettes on non-standard fields via cohort consensus while falling back to categorical colors when observed values are non-semantic, and preserve explicit `colors` overrides across categorical axes.
- Order grouped semantic axis series calmly outward from zero (`TRACE → DEBUG → success/2xx → INFO/3xx → WARN/4xx → ERROR/5xx → FATAL`, with unknown/NULL last while keeping explicit color overrides in semantic order) and tune `--color-chart-semantic-warning` (`#c98100` light / `#f5c438` dark, line `#9c6500` / `#f8d05a`) to meet WCAG 2.1 AA contrast in both themes.

## v0.1.1 (2026-10-29)

### New features

- Include snapshot-scoped exact source context (`MetricInspectionContext`, `TraceInspectionContext`, and `ProfileInspectionContext`) in headless `onInspect` and `onSelect` callbacks and Web Component `scope-inspect` and `scope-select` events.

- Add optional `loading` and `error` state properties on headless `ChartView` instances (and `ViewOptions`) so headless metric, trace and profile views render the same shimmer loading indicator (`Loading chart…`), real error messages in `--color-text-danger` (`role="alert"`), and unified `No data` empty copy as Web Components.

### Improvements

- Unify absence grammar across all formatters, charts, headless views and Web Components: map non-finite values (`NaN`, `±Infinity`) cleanly to `—` instead of leaking raw `NaN`/`Infinity` strings, keep standalone zero (`0`) distinct from unit/decimal zero (`0.0 ms`, `0.0%`), SQL `NULL`, and missing `—`, render declared time-series gaps with 45° diagonal hatching (`--color-chart-absence-hatch`), `text-primary`-derived absence tokens (`--color-chart-absence-{gap,hatch,border,partial,omitted}`), unified dash tokens (`--scope-chart-dash-{absence,context,series,guide}`), and default `Missing data` label (distinct from empty-state `No data`), render omitted bucket overhangs with dashed outlines, render `top-list` NULL value labels as muted `—` without coercing to zero, and provide human-readable `missing` / `SQL NULL` ARIA labels for screen readers.

- Reduce exact-reading formatting and narrow-label layout costs while preserving source values and chart geometry.

## v0.1.0 (2026-10-28)

- Initial release of ScopeView.
