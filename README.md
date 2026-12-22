# ScopeView

A small Canvas and SVG chart library for metric charts (including 2D heatmaps, multi-column summary tables, and composite KPI scalars), trace waterfalls and differential flame graphs, with a CLI for exporting offline HTML or standalone SVG. ScopeView preserves exact source readings, shares WCAG 2.1 AA contrast-verified light/dark tokens and has no runtime npm dependencies.

Read the full guides and interactive gallery at [scopeview.scopedb.io](https://scopeview.scopedb.io).

## Choose a starting point

Try the [single-chart gallery](https://scopeview.scopedb.io/examples.html) or open the [view playground](https://scopeview.scopedb.io/playground.html) to inspect linked rows and export SVG. Follow [composed views](https://scopeview.scopedb.io/composition.html) to build the example. For generated layouts, start with [agent handoff](https://scopeview.scopedb.io/agents.html).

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

## Compose data views

Use a versioned `ViewSpec` when multiple nodes share data. The host decides which results and columns the caller may see. Supply only authorized data. For external input, pass the decoded JSON through `parseViewSpec` before binding. Source names refer only to the snapshots you supply.

```ts
import { snapshot, parseViewSpec, bind } from '@scopedb/scopeview';
import { mount } from '@scopedb/scopeview/browser';
import { renderViewToSvg } from '@scopedb/scopeview/svg';

const events = snapshot({
  fields: [{ name: 'time', data_type: 'timestamp' }, { name: 'count', data_type: 'number' }],
  rows: [['2026-01-01T03:00:00Z', '0'], ['2026-01-01T04:00:00Z', '27']]
}, {
  scope: 'events/hourly', revision: 'r1',
  semantics: { time: { kind: 'buckets', field: 'time', intervalMs: 3600000, coverage: 'unknown' } }
});
const spec = parseViewSpec({
  version: 1,
  root: { kind: 'group', id: 'summary', direction: 'column', children: [
    { kind: 'text', id: 'heading', text: 'Hourly events' },
    { kind: 'chart', id: 'trend', source: 'events', linkTime: 'hour',
      spec: { visualization: 'line', encoding: { x: 'time', y: ['count'] } } },
    { kind: 'table', id: 'details', source: 'events', linkTime: 'hour', fields: ['time', 'count'] }
  ] }
});
const view = bind(spec, { events });
const reading = view.readTime('trend', Date.parse('2026-01-01T03:30:00Z'));
const svg = renderViewToSvg(view, { width: 720, height: 420 });
const ui = mount(document.querySelector<HTMLElement>('#chart')!, view, { onSelect: console.log });
ui.theme = 'dark';
// Use await ui.update(bind(spec, nextSources)) on refresh and ui.dispose() on unmount.
```

The root, `/theme` and `/svg` work without a DOM. Snapshots own a copy of the input. Change the opaque revision when the result changes. Use a different scope when the query context changes. A view can contain up to 64 nodes across 8 levels. Each result uses the existing document limits. Keep trace and profile documents on their dedicated entry points.

Views with declared time semantics use UTC for the corresponding time axis. Time links use equal epoch-aligned bucket widths. A read outside an explicit half-open window returns `null`. Within the window, readings distinguish `observed`, `partial`, `gap` and `unknown`. Exact cells keep SQL NULL and numeric strings separate. Only an explicit gap marks a missing bucket. Rows wrap on narrow screens, tables page by 100 rows, and SVG export throws if the full table cannot fit.

Keep node IDs stable across refreshes. A compatible selection follows its UTC interval across revisions. Each mount owns independent state. During replacement `ui.current` keeps the last successful view. A committed update resolves true, a superseded or disposed update resolves false, and an invalid replacement rejects. Guard against out-of-order fetches in the host before submitting updates.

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
