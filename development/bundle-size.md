# Bundle checks

Run `pnpm build` followed by `pnpm test:bundle`. Tests bundle consumers through the package's public exports, keeping the exports they use reachable. Sizes include all emitted JavaScript and CSS, compressed with gzip; imported chunks are not measured as empty entry stubs.

## Budget policy

ScopeView maintains zero runtime npm dependencies and enforces per-entry gzip ceilings across public subpaths:

- **Lightweight KPI entry (`/scalar`)**: ≤ 6.5 KiB gzip, HTML/SVG only with zero Canvas dependency (includes ScopeView's shared number grammar, BCP 47 locale validation, structured numeric/percent delta formatting, and outcome direction glyphs).
- **First-screen single-chart entries (`/chart/*`, `/trace`, `/flame`)**: ≤ 41 KiB gzip per entry. First-screen pages that only need one chart type should import `/chart/<type>` (for example, `/chart/axis` or `/chart/top-list`).
- **All-metrics bundle (`/chart`)**: ≤ 50 KiB gzip (bundles all nine metric chart types plus scalar rendering together).
- **Core library total (`/headless`, `scopeview.js`, Web Components `/element` and `/register`)**: ≤ 80 KiB gzip total.
- **Per-feature incremental cost**: ≤ 10 KiB gzip per optional capability (such as sparklines, gap bands, annotations, heatmaps, or interactions).
- **Heavy domain subpaths** (such as future geographic/H3 map modules): opt-in subpaths with separate budgets outside the 80 KiB core cap.
- **On-demand loading shape**: at most 2 loading levels (no chained dynamic waterfalls) and at most 9 split chunks across the library; direct ESM subpath consumers should fetch at most 3 static files per subpath.

The tests verify that the root API runs without browser globals, unused imports disappear, Web Components register only through the explicit registration entry, and font imports retain their CSS and files. Importing the scalar factory from the headless entry or its dedicated subpath must retain the same package modules and exports. Fixed metric entries are measured independently. The optional report loader stays lazy with at most nine dynamic split chunks and one parallel dynamic hop (at most two loading levels, no nested dynamic imports), and every direct `dist/` ESM subpath fetches at most three static files.

| Consumer                          | Maximum gzip |
| --------------------------------- | -----------: |
| Scalar                            | 6.5 KiB      |
| Query result inference (`/infer`) | 7.5 KiB      |
| Headless interactions             | 9 KiB        |
| Multi-column table (`/chart/table`) | 14 KiB     |
| Axis charts                       | 50 KiB       |
| Heatmap                           | 42.5 KiB     |
| Donut, top-list                   | 41.5 KiB each |
| Scatter, treemap                  | 41 KiB each  |
| DOM-free SVG exporter (`/svg`)    | 54 KiB       |
| All metrics (`/chart`)            | 59 KiB       |
| Trace                             | 28.5 KiB     |
| Profile                           | 27.5 KiB     |
| All-family headless               | 67 KiB       |
| All-family standalone script      | 66 KiB       |
| Initial report loader             | 2 KiB        |
| Direct `dist/` ESM subpath        | ≤ 3 files    |
| Report dynamic split chunks       | ≤ 9 (1 hop)  |

These limits exclude caller data and optional fonts. Font retention is checked separately. Platform archives also include a Node executable, so browser budgets do not describe their download sizes. Metric and standalone budgets include ~1.4 KiB gzip for automatic OpenTelemetry, HTTP, gRPC, and cohort-consensus semantic palette matching, calm-to-severe semantic series ordering, and categorical axis override parity, ~2.0 KiB gzip in `/scalar` (~1.1 KiB in `/chart`, ~1.6 KiB in `/headless` and `scopeview.js`) for composite KPI `delta` readings and inline SVG `sparkline` geometry, ~0.9 KiB gzip in `/chart`, `/chart/axis`, `/headless`, and `scopeview.js` (~0.5 KiB in other fixed metric entries) for `semantics.time.gapIntervals`, ~1.0 KiB gzip in `/chart`, `/chart/axis`, `/headless`, and `scopeview.js` (~0.7 KiB in other fixed metric entries) for `options.annotations`, ~0.9 KiB gzip in `/chart`, `/chart/top-list`, `/headless`, and `scopeview.js` (~0.4 KiB in other metric entries) for `options.rowSparklines`, `options.rowLinks`, and click/Enter/Space navigation hooks, ~2.9 KiB gzip in Canvas chart entries for dashboard redraw optimizations (shared cooperative rAF batch scheduler, cross-chart CSS color caching, `IntersectionObserver` off-screen pixel deferral with `beforeprint`/`toDataURL`/`toBlob` flush, and selective resize/theme invalidation; `/scalar` pays zero bytes for Canvas runtime optimizations), ~0.9 KiB gzip in `/scalar` (~0.2–0.6 KiB in `/chart/axis`, `/chart/scatter`, `/trace`, and `/flame`) for the unified number grammar (U+2212 minus, deterministic BCP 47 `locale` validation and formatting, 1-decimal share precision, structured numeric scalar deltas, and donut center display units), ~0.55 KiB gzip in `/chart/top-list` (saving ~46 B in `/headless`) for unifying KPI scalar and `top-list` sparklines onto one shared module (`src/data/sparkline.ts`), ~0.7–0.8 KiB gzip in Canvas entries (`+35 B` in `/scalar`, `+707–708 B` in `/trace` and `/flame`, `+735–778 B` in `/chart/*` and `/chart`, `+819 B` in `/headless` and `scopeview.js`) for the unified absence grammar (canonical copy table in `src/data/absence.ts`, non-finite `NaN`/`±Infinity` → `—` formatting, `text-primary`-derived absence surface/hatch/border/omitted/partial tokens and `--scope-chart-dash-*` dash tokens, 45° hatched gap texture and dashed omitted outlines on Canvas, muted `—` top-list NULL labels, and headless `loading` shimmer + real `error` alert state parity), the first-class 2D matrix `heatmap` family (`/chart/heatmap`, 37.8 KiB gzip = ~34.4 KiB shared ScopeView core + ~3.2–3.5 KiB heatmap-specific layout/scale/legend code) plus rounded/hatched/gradient Canvas rect primitives, `color(srgb ...)` WCAG contrast resolution, and matrix crosshair/cell-avoidance tooltip positioning (adds ~3.8 KiB gzip in `/chart`, `/headless`, and `scopeview.js`, ~1.1–1.4 KiB in other fixed metric entries, ~0.65 KiB in `/trace` and `/flame`, and 0 bytes in `/scalar`), ~0.35–0.40 KiB gzip in view entries (+34 B in `/scalar`) for the shared `tooltip.css` partial, two-weight (`400`/`600`) typography unification, and `light-dark()` dark tooltip elevation, ~0.6 KiB gzip in `/chart/donut`, `/chart`, `/headless`, and `scopeview.js` for balanced PAVA vertical de-overlapping and non-crossing 2-segment bent-elbow donut leader polylines (`0.75px` `--color-chart-leader`), and ~0.35 KiB gzip across Canvas view entries for container-bounded tooltip flipping/clamping (`placeChartTooltip`/`positionInspection`) and suppressing underlying x-axis tick labels overlapped by the active x-axis highlight pill.

The checks work in a shallow clone or a source archive without requiring Git history. v0.3.0 dashboard and observability additions account for `+0 B` in `/scalar` (`6.45 KiB`), `+1.26 KiB` in `/trace` (`27.61 KiB`, classic DFS waterfall layout, critical-path highlighting, span event markers, and hierarchy search), `+1.01 KiB` in `/flame` (`26.67 KiB`, differential `baselineSelfWeight` ramp, bottom-up flame orientation, and hierarchy search), `+2.4–2.9 KiB` in non-axis single-chart entries (`unitFamily` auto-scaling semantic units and extended metric document options), `+7.5 KiB` in `/chart/axis` (`48.54 KiB`, `log`/`symlog` scales, explicit Y bounds, `timeZone` calendar stepping and bucket-centered daily ticks, `stack: 'percent'`, `seriesOrder`/`seriesLimit`, horizontal `thresholds`, range `annotations`, secondary `y2` combo marks, quantile `bands`, and `compare` ghost baselines), and three opt-in zero-overhead subpaths: `/infer` (`6.63 KiB`), `/chart/table` (`13.03 KiB`), and `/svg` (`52.76 KiB`). Change a limit only when the added capability justifies the download cost and state the exact byte delta in the pull request.
