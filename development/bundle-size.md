# Bundle checks

Run `pnpm build` followed by `pnpm test:bundle`. Tests bundle consumers through the package's public exports, keeping the exports they use reachable. Sizes include all emitted JavaScript and CSS, compressed with gzip; imported chunks are not measured as empty entry stubs.

## Budget policy

ScopeView maintains zero runtime npm dependencies and enforces per-entry gzip ceilings across public subpaths:

- **Lightweight KPI entry (`/scalar`)**: ≤ 5 KiB gzip, HTML/SVG only with zero Canvas dependency. Note: `/scalar` is currently at the 5 KiB ceiling (~5,114–5,120 B gzip); do not add further capabilities to this entry point—place new features in dedicated subpaths instead.
- **First-screen single-chart entries (`/chart/*`, `/trace`, `/flame`)**: ≤ 40 KiB gzip per entry. First-screen pages that only need one chart type should import `/chart/<type>` (for example, `/chart/axis` or `/chart/top-list`).
- **All-metrics bundle (`/chart`)**: ≤ 44 KiB gzip (bundles all eight metric chart types plus scalar rendering together).
- **Core library total (`/headless`, `scopeview.js`, Web Components `/element` and `/register`)**: ≤ 80 KiB gzip total.
- **Per-feature incremental cost**: ≤ 10 KiB gzip per optional capability (such as sparklines, gap bands, annotations, or interactions).
- **Heavy domain subpaths** (such as future geographic/H3 map modules): opt-in subpaths with separate budgets outside the 80 KiB core cap.
- **On-demand loading shape**: at most 2 loading levels (no chained dynamic waterfalls) and at most 8 split chunks across the library; direct ESM subpath consumers should fetch at most 3 static files per subpath.

The tests verify that the root API runs without browser globals, unused imports disappear, Web Components register only through the explicit registration entry, and font imports retain their CSS and files. Importing the scalar factory from the headless entry or its dedicated subpath must retain the same package modules and exports. Fixed metric entries are measured independently. The optional report loader stays lazy with at most eight dynamic split chunks and one parallel dynamic hop (at most two loading levels, no nested dynamic imports), and every direct `dist/` ESM subpath fetches at most three static files.

| Consumer                          | Maximum gzip |
| --------------------------------- | -----------: |
| Scalar                            | 5 KiB        |
| Axis charts                       | 37 KiB       |
| Scatter                           | 34 KiB       |
| Donut, top-list, treemap          | 34 KiB each  |
| All metrics (`/chart`)            | 44 KiB       |
| Trace                             | 24 KiB       |
| Profile                           | 23 KiB       |
| All-family headless               | 50 KiB       |
| All-family standalone script      | 50 KiB       |
| Initial report loader             | 2 KiB        |
| Direct `dist/` ESM subpath        | ≤ 3 files    |
| Report dynamic split chunks       | ≤ 8 (1 hop)  |

These limits exclude caller data and optional fonts. Font retention is checked separately. Platform archives also include a Node executable, so browser budgets do not describe their download sizes. Metric and standalone budgets include ~1.4 KiB gzip for automatic OpenTelemetry, HTTP, gRPC, and cohort-consensus semantic palette matching, calm-to-severe semantic series ordering, and categorical axis override parity, ~2.0 KiB gzip in `/scalar` (~1.1 KiB in `/chart`, ~1.6 KiB in `/headless` and `scopeview.js`) for composite KPI `delta` readings and inline SVG `sparkline` geometry, ~0.9 KiB gzip in `/chart`, `/chart/axis`, `/headless`, and `scopeview.js` (~0.5 KiB in other fixed metric entries) for `semantics.time.gapIntervals`, ~1.0 KiB gzip in `/chart`, `/chart/axis`, `/headless`, and `scopeview.js` (~0.7 KiB in other fixed metric entries) for `options.annotations`, ~0.9 KiB gzip in `/chart`, `/chart/top-list`, `/headless`, and `scopeview.js` (~0.4 KiB in other metric entries) for `options.rowSparklines`, `options.rowLinks`, and click/Enter/Space navigation hooks, and ~2.9 KiB gzip in Canvas chart entries for dashboard redraw optimizations (shared cooperative rAF batch scheduler, cross-chart CSS color caching, `IntersectionObserver` off-screen pixel deferral with `beforeprint`/`toDataURL`/`toBlob` flush, and selective resize/theme invalidation; `/scalar` pays zero bytes for Canvas runtime optimizations).

The checks work in a shallow clone or a source archive without requiring Git history. Change a limit only when the added capability justifies the download cost and state the exact byte delta in the pull request.
