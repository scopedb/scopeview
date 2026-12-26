# Changelog

All significant changes to ScopeView are documented in this file.

## Unreleased

### New features

- Expand composed views (`ViewSpec v1`, `snapshot()`, `/browser`, and `/svg`) with embeddable dashboard primitives: 12-column responsive Bento `grid` nodes (`columns` and child `span`) with matching SVG track alignment, self-contained `title`/`description`/`height` card metadata, safe agent-validated `chart.options` (`stack`, `yAxis`, `thresholds`, `annotations`, `compare`, `seriesOrder`, `seriesLimit`, `seriesMarks`, `timeZone`, `labels`, `orientation`, `colors`), compact interactive solo/toggle `legend` bars, proportional table `barFields`, and full `QuantityDisplay` (`unitFamily`, `divisor`, `decimals`) support on `SnapshotOptions.units`.
- Upgrade `mount()` in `@scopedb/scopeview/browser` with optional `surface: 'cards'` framing, synchronized live hover crosshairs across `linkTime` peers (`onCursorChange`), bucket-snapped Brush-to-Zoom callbacks (`onRangeSelect`), flicker-free in-place `update()` reconciliation preserving hidden series and `<canvas>` instances, non-blocking `ui.refreshing` indicator, and Hover-Pause reading protection (`update(next, { deferWhileInspecting: true })`, `pendingUpdate`, `flushPending()`).
- Link charts and tables with different bucket durations through the same `linkTime`. Each panel reads its own bucket at the selected instant.

### Bug fixes

- Keep pinned values consistent with visible series and metric units. Receive the clicked row or chart target in `onSelect` and use `readTime` to read the full bucket.
- Deliver a brush selection against its original snapshot before applying a deferred refresh.

## v0.5.0 (2026-12-22)

### Breaking changes

- Metric pins based on row or annotation positions now clear on document replacement and are omitted from saved view state. Pie slices and uniquely labeled ranked categories follow their category across reordering. Discard old positional pins and treat new keys as opaque.

### New features

- Set `theme.colors.accent` to style actions, focus and time ranges independently of the chart palette.
- Compose charts, tables and plain text from reusable result snapshots. Use `parseViewSpec` for external descriptions, `bind` to resolve host-provided sources, `mount` from `/browser` for linked time selections, and `renderViewToSvg` from `/svg` for static output.
- Call `SceneHitIndex.pick(position, pathHit?)` to inspect targets, series and overlapping points without a browser. Custom hosts can restrict positional keys to one data snapshot with `identityScope`.
- Use the host option `scatterId` with a unique source field name to retain the selected point across reordered snapshots. The chart document stays at version 1.

### Improvements

- Composed views distinguish leading titles, align numeric columns and highlight the selected table row. Click any cell to select its row and use `clearSelection()` to dismiss a linked selection from host controls. Whole-minute UTC timestamps keep the original value for inspection and export.

### Bug fixes

- Composed charts read inherited host styles on the first frame.
- Import `resolveTheme` from `/theme` in TypeScript projects without DOM types.
- Assign a declared gap's exclusive right edge to the next time bucket. Project time relative to the start of the domain to avoid shifting bucket boundaries at large timestamps.
- Honor explicit SVG document heights below 48px, including header space. If the requested header leaves no plot area, increase the height or omit `includeHeader`.

## v0.4.0 (2026-12-09)

### New features

- Add a first-class metric cumulative bridge `waterfall` visualization (`spec.visualization: 'waterfall'`, dedicated `@scopedb/scopeview/chart/waterfall` subpath entry, lazy `/report` split chunk, `/svg` standalone export, and `/infer` support) with floating positive/negative delta bars, zero-anchored subtotal and total pillars (`spec.encoding.kind` or `options.waterfallTotals`), dashed horizontal connector bridges, collision-avoided signed step labels, `options.waterfallPolarity` (`'higher-is-better' | 'lower-is-better' | 'neutral'`), and exact running-total bridge tooltips.
- Redesign `/trace` and `/flame` with a theme-tuned surface-tinted fill + crisp `1px` saturated border palette (`2px` corner radius and `1px` sibling frame gaps) that maintains uniform high-contrast label ink (`> 8.5:1`) across Light and Dark themes without black/white polarity flipping, plus unclipped 3-tier waterfall duration placement (`outside-right`, `outside-left`, `inside-right`) so root and right-reaching bottleneck spans always display exact durations.
- Expand `/trace` with OpenTelemetry `spans[].kind` (`'internal' | 'server' | 'client' | 'producer' | 'consumer'`), `spans[].statusMessage`, multi-phase sub-bars (`spans[].phases` for network `connect/tls/wait/receive` or query `queue/compute/io` waterfalls), uncovered self-time vs child-wait dual-tone slices (`options.showSelfTime`), vertical reference lines (`markers` for TTFB/SLO budgets), `options.colorBy` (`'service' | 'status' | 'selfTime'`), and `summarizeTrace(compiled)` service/critical-path attribution.
- Expand `/flame` with `options.colorBy` (`'auto' | 'package' | 'name' | 'self' | 'diff'`, grouping subsystem modules by directory/namespace prefix by default and scaling differential rose/emerald tints smoothly with inline `±%` and `%` share suffixes), Left-Heavy sibling ordering (`options.sort: 'heavy'`), sibling frame merging (`options.mergeSiblings`), cross-stack symbol aggregation (`compiled.symbols`) with hover peer outlining across parallel call stacks, `summarizeProfile(compiled)` hotspot & regression rankings, and `profileFromFolded(folded, { baselineFolded? })`.
- Add a 64-bucket density + error overview minimap strip (`options.minimap: 'auto' | boolean`) with click/drag viewport scrubbing, double-click zoom-to-node, direct click-to-collapse on waterfall tree `▸`/`▾` disclosure chevrons, a built-in toolbar filter input with match counter/share readout and `Enter`/`Shift+Enter` navigation on `<scope-trace>` and `<scope-flame>`, structured `searchHierarchy` predicates (`service:`, `status:`, `kind:`, `critical:`, `is:`, `duration:>50ms`, `self:`, `share:>5%`, `delta:>0`, `attr.<k>:<v>`, `-` negation), and headless hierarchy controls (`setHierarchySearch`, `getHierarchySearch`, `zoomHierarchyToNode`, `toggleHierarchyCollapse`, `setHierarchyCollapsed`, `getHierarchyCollapsed`, `setHierarchyViewport`, `getHierarchyViewport`) in `@scopedb/scopeview/interactions`.

### Improvements

- Optimize 10,000–100,000 span/frame compilation, layout, pan/zoom, and live search via pre-parsed `BigInt` span bounds, monomorphic lazy tooltip and duration-note evaluation, streaming O(1)-memory adaptive sub-pixel horizontal LOD coalescing (prioritizing `error > matched > critical-path > widest` spans while preserving full logical keyboard/pin navigation), `WeakMap`-cached search haystacks (`< 1.5 ms` warm structured search on 20,000 nodes), O(1) `withHierarchyHighlight` index reuse (`< 15 ms` live keystroke relayout on 20,000 spans), and SVG `SceneMark` opacity parity on rectangles and text.

## v0.3.0 (2026-12-09)

### New features

- Add auto-scaling semantic unit families (`unitFamily`: `'bytes-iec'`, `'bytes-si'`, `'duration-ns'`, `'duration-ms'`, `'duration-s'`, `'percent'`, `'percent-ratio'`, `'currency-usd'`, `'rate'`) on `options.values` across all metric charts and tables so axis ticks and exact readings scale coherently across orders of magnitude while preserving raw source strings.
- Add explicit `options.timeZone` (`'UTC'` or any valid IANA time zone) for deterministic timezone-aligned temporal axis stepping, captions, tooltips, and bucket-centered discrete daily/monthly bar labels without trailing exclusive-end ticks.
- Add `options.yAxis` (`scale: 'linear' | 'log' | 'symlog'`, `min`, `max`, `softMax`) and `options.stack: 'percent'` (`0%–100%` normalized stacked bars and areas retaining exact source quantities alongside share percentages).
- Add dashboard axis analytical marks and series controls: horizontal SLO lines and shaded zones (`options.thresholds`), shaded time-range event intervals (`options.annotations[].endTime`), secondary right-hand value axes (`spec.encoding.y2`) with per-series mark overrides (`options.seriesMarks` for `bar + line` combo panels), shaded quantile/confidence envelopes (`spec.encoding.bands`), time-shifted baseline ghost lines with signed delta tooltips (`options.compare`), explicit series ordering (`options.seriesOrder`), and automatic Top-N + residual `"Other"` folding (`options.seriesLimit`).
- Add a dedicated `@scopedb/scopeview/chart/table` (`createTable`) multi-column summary table entry with tabular numeric alignment, proportional bar meters (`barFields`), semantic status tone dots, inline `rowSparklines`, validated `rowLinks`, and interactive `aria-sort` column sorting.
- Add headless dashboard coordination and interaction hooks in `@scopedb/scopeview/interactions`: `enableRangeSelection` for pointer/keyboard bucket-snapped time brushing, `enableChartLinks` for zero-boilerplate `ChartLinkGroup` cursor projection and live `onLinkedInspect` panel readouts, `setHiddenSeries` / `getHiddenSeries` / `toggleSeriesVisibility` / `getSeriesSummaries` for custom host legends, and `view.update(document, { preserveViewState: true })`.
- Add classic DFS parent-child waterfall layout (`options.layout: 'waterfall'`), `bigint` critical-path computation (`showCriticalPath`), and span event/exception markers (`spans[].events`) to `/trace`, differential flame-graph coloring (`frames[].baselineSelfWeight`) and bottom-up flame orientation (`options.orientation: 'flame'`) to `/flame`, and `searchHierarchy` across both hierarchy families.
- Add DOM-free SQL/ScopeDB result normalization and chart specification inference in `@scopedb/scopeview/infer` (`normalizeDataType`, `fromQueryResult`, `inferChartSpec`, `availableVisualizations`, `coerceChartSpec`) and DOM-free standalone SVG rendering in `@scopedb/scopeview/svg` (`renderSceneToSvg`, `renderDocumentToSvg`, `createApproxMeasureText`) plus CLI `scopeview render --format svg`.

## v0.2.0 (2026-12-07)

### New features

- Add a first-class 2D matrix `heatmap` visualization (`spec.visualization: 'heatmap'`, dedicated `/chart/heatmap` subpath entry, lazy `/report` split chunk, and `examples/documents/heatmap.json`) with categorical `x` / `y`, numeric `value`, and optional numeric `sampleSize` encodings; sequential and colorblind-safe diverging (`terracotta ↔ neutral ↔ teal`) theme-aware color scales (`options.colorScale`, `options.midpoint`); partial-data 45° diagonal hatching and warning tooltips for low-sample cells (`options.lowSampleThreshold`); explicit separation of real zero (`0`), explicit `NULL`, and absent `(x, y)` missing cells (`—` with dashed border); WCAG contrasting tabular cell labels (`options.labels`, including CSS Color 4 `color(srgb ...)` contrast support); continuous gradient legend bar with `Low sample` and `No data` swatches; and row/column crosshair highlighting on hover and keyboard inspection.
- Add optional `delta` (`value`, `format`, `display`, `label`, `direction`, `polarity`) with library-formatted numeric/percent values, explicit `▲`/`▼` direction glyphs, dedicated `--color-chart-outcome-{good,bad,neutral}` tokens, and Canvas-free inline SVG `sparkline` (`SparklineSpec`: `values`, `color`, `label`, `endpointDot`) fields to `ScalarValue` in `createScalar` for composite KPI cards with explicit gap breaks, series-identity `-line` coloring (never KPI outcome good/bad color), and accessible `<svg role="img">` summaries.
- Add optional `locale` (BCP 47 tag, defaulting to `'en-US'`) on `ChartOptions`, `EntityOptions` and `createScalar` options for deterministic number formatting across host locales.
- Add optional `semantics.time.gapIntervals` (`{ start, end, label? }[]`) on both point and bucket time-series documents to render shaded missing-data bands with labels, break lines/areas and partially overlapping buckets cleanly across gaps, layer gaps above `completeThrough` partial shading, and show the gap label on hover instead of snapping to adjacent data points.
- Add optional `options.annotations` (`time`, `label`, `description`, `kind: 'line' | 'point'`, `value`, `color`) on temporal axis charts for vertical event rules and point markers with collision-avoided inline labels, hover explanations, and a neutral `--color-chart-annotation` default.
- Add optional `options.rowSparklines` (accepting unified `SparklineSpec` objects or shorthand arrays) and `options.rowLinks` on `top-list` charts for per-row inline mini trend lines sharing the exact sparkline geometry, `-line` identity paint, dashed empty baseline, optional `endpointDot`, and trend summary with KPI scalars, plus validated `http(s)://` or site-relative `/...` row links activated on click or Enter/Space via headless `onNavigate` or cancelable Web Component `scope-navigate` events.

- Add optional `loading` and `error` state properties on headless `ChartView` instances (and `ViewOptions`) so headless metric, trace and profile views render the same shimmer loading indicator (`Loading chart…`), real error messages in `--color-text-danger` (`role="alert"`), and unified `No data` empty copy as Web Components.

### Improvements

- Unify tooltip styling and two-weight (`400`/`600`) typography across headless views, Web Components, and HTML scalars: share one canonical tooltip stylesheet (`src/theme/tooltip.css`) with semibold tabular numeric readings, monospace context, warning/danger tone dots, and theme-aware `light-dark()` tooltip shadows; align `/scalar` KPI values and labels and headless donut centers to the shared `600` weight and `12px` label scale; unify inspector persistence badges to `Pinned` across metric, trace, and profile charts; and place entity names and single-source swatches consistently on the tooltip heading for donut, scatter, top-list, and treemap charts.
- Replace straight diagonal donut callout leader lines with balanced, vertically de-overlapped 2-segment bent elbow polylines (`0.75px` thin `--color-chart-leader`, `#18181b` in light mode and `#cbd5e1` in dark mode) with strictly horizontal tails and a 5px breathing gap before each label.
- Distinguish `--color-chart-semantic-unknown` (`#917f6d` light / `#a08e7c` dark, line `#6c5c4c` / `#c4b3a1`) with a warm-stone neutral palette clearly separated from cool blue-slate `trace` and `debug` levels while maintaining WCAG AA contrast (`3.85:1` / `5.19:1` fill, `6.42:1` / `8.04:1` line).
- Avoid intra-chart color collisions in the default `'consistent'` categorical color strategy (`assignConsistentSlots`) via canonical lexicographical two-pass FNV-1a hashing with linear probing, preserving deterministic cross-chart identity and row-order invariance while guaranteeing pairwise-distinct colors within any chart up to palette size.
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

### Improvements

- Reduce exact-reading formatting and narrow-label layout costs while preserving source values and chart geometry.

## v0.1.0 (2026-10-28)

- Initial release of ScopeView.
