# ScopeView

A small Canvas and SVG chart library for metric charts (including 2D heatmaps, multi-column summary tables, and composite KPI scalars), trace waterfalls and differential flame graphs, with a CLI for exporting offline HTML or standalone SVG. ScopeView preserves exact source readings, shares WCAG 2.1 AA contrast-verified light/dark tokens and has no runtime npm dependencies.

Read the full guides and interactive gallery at [scopeview.scopedb.io](https://scopeview.scopedb.io).

## Highlights

- **Modular tree-shaken views & utilities**: `line`, `area`, `bar` (`/chart/axis`), `scatter` (`/chart/scatter`), `heatmap` (`/chart/heatmap`), `pie` donut (`/chart/donut`), `top-list` (`/chart/top-list`), `treemap` (`/chart/treemap`), multi-column summary tables (`/chart/table`), composite KPI scalars (`/scalar`), trace waterfalls (`/trace`), flame graphs (`/flame`), SQL/ScopeDB result inference (`/infer`), and DOM-free SVG rendering (`/svg`).
- **Dashboard & observability primitives**: auto-scaling semantic `unitFamily` formatting (`bytes-iec`, `bytes-si`, `duration-ns/ms/s`, `percent`, `currency-usd`, `rate`), `log`/`symlog` scales and explicit Y-axis bounds, explicit `'UTC'` and IANA `timeZone` alignment, horizontal SLO `thresholds` and time-range `annotations`, dual-axis `y2` combo marks, quantile `bands`, time-shifted `compare` ghost baselines, `seriesLimit` `"Other"` rollup, and zero-boilerplate multi-panel `ChartLinkGroup` cursor sync.
- **String-backed exact readings**: 64-bit counters, nanosecond trace spans, and high-precision decimals stay encoded as strings from JSON input through interactive inspection.
- **Honest absence grammar**: declared time-series outages (`semantics.time.gapIntervals`) render with 45° diagonal hatching, low-sample heatmap cells show diagonal hatch overlays, and real zeros (`0`), explicit `NULL`s, and missing observations (`—`) remain visually distinct.
- **WCAG 2.1 AA light/dark tokens & two-weight typography**: automated contrast checks verify every text, outcome, semantic status, and series token across light and dark themes, paired with Inter `400`/`600` tabular figures (`tnum`) and unified tooltips.
- **Composite KPIs & ranked tables**: Canvas-free `/scalar` KPIs support directional outcome `delta` readings (`▲`/`▼`) and inline SVG `sparkline`s, while `top-list` rows support `rowSparklines` and validated `rowLinks` (`onNavigate` / `scope-navigate`).

## Install the library

The package ships ESM and TypeScript declarations. In your web application:

```sh
npm install @scopedb/scopeview
# or: pnpm add @scopedb/scopeview
# or: bun add @scopedb/scopeview
```

## Export HTML with the CLI

Run the CLI without adding a project dependency. Choose your package manager; all three commands require Node.js 24+.

```sh
# npm
npx --yes @scopedb/scopeview example heatmap > chart.json
npx --yes @scopedb/scopeview render chart.json --output chart.html

# pnpm
pnpm dlx @scopedb/scopeview example heatmap > chart.json
pnpm dlx @scopedb/scopeview render chart.json --output chart.html

# Bun
bunx @scopedb/scopeview example heatmap > chart.json
bunx @scopedb/scopeview render chart.json --output chart.html
```

Open `chart.html` in a browser. It contains the data and renderer and works offline. If the package is already installed in your project, use `npx scopeview`, `pnpm exec scopeview` or `bunx scopeview`. Add `--help` to list commands.

For machines without Node.js or Bun, download a platform archive from [GitHub Releases](https://github.com/scopedb/scopeview/releases). Extract the complete directory and run `bin/scopeview` (`bin\scopeview.cmd` on Windows); the archive includes its own Node runtime.

## Draw a chart

Add a host to your HTML:

```html
<div id="chart" style="--scope-chart-height: 280px"></div>
```

Then add this to your application's browser entry (or import a narrower subpath such as `@scopedb/scopeview/chart/heatmap` or `@scopedb/scopeview/scalar`):

```ts
import { createChart } from '@scopedb/scopeview/chart';

const chart = createChart(document.querySelector<HTMLElement>('#chart')!, {
  version: 1,
  data: {
    fields: [
      { name: 'service', data_type: 'string' },
      { name: 'requests', data_type: 'number' }
    ],
    rows: [
      ['api', '120'],
      ['worker', '80']
    ]
  },
  spec: {
    visualization: 'bar',
    encoding: { x: 'service', y: ['requests'] }
  }
});
// Call chart.update(document) for new data and chart.dispose() on unmount.
```

See [getting started](docs/getting-started.md) for setup and [framework integration](docs/frameworks.md) for mounting and cleanup.

## Documentation

Browse the published docs at [scopeview.scopedb.io](https://scopeview.scopedb.io) or read the Markdown guides in this repository:

| Task                                  | Guide                                                              |
| ------------------------------------- | ------------------------------------------------------------------ |
| Choose chart types and interfaces     | [Overview](docs/overview.md), [Chart families](docs/charts.md)     |
| Prepare data and preserve precision   | [Data format](docs/data.md)                                        |
| Export HTML or use the CLI            | [CLI reference](docs/cli.md), [HTML export API](docs/embedding.md) |
| Update charts and handle interactions | [Headless API](docs/headless.md), [Web Components](docs/api.md)    |
| Customize themes, fonts and colors    | [Styling](docs/styling.md), [Design tokens](docs/design-tokens.md) |
| Try complete examples                 | [Gallery](docs/examples.md)                                        |

For development, see [Contributing](CONTRIBUTING.md). Release history and publication instructions are in [CHANGELOG.md](CHANGELOG.md) and [RELEASE.md](RELEASE.md).

## License

[Apache License, Version 2.0](LICENSE). Optional Inter font assets retain their own license in `dist/fonts/LICENSE`.
