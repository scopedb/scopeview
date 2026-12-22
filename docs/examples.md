---
description: Try interactive chart examples and open matching mount code, configuration and input data.
---

# Chart gallery

Choose the [view playground](playground.md) for a linked chart and table, snapshot updates and SVG download. For a single chart, try the gallery below or [compare chart families](charts.md).

## Live gallery

Choose a chart, try its options and copy the three files below it. **Docs** opens the matching component guide. The URL saves the chart type for sharing.

<ChartDemo gallery show-code />

## Run an example

These steps install the single-chart package. For linked views, follow [Install the preview](composition.md#install-the-preview) instead. The source tabs use npm package imports and JSON modules. Use a build tool that resolves both, such as Vite. The steps below create a small local application with Node.js 24+.

### Create a project

```sh
mkdir scopeview-example
cd scopeview-example
```

::: code-group

```sh [npm]
npm init -y
npm install @scopedb/scopeview
npm install --save-dev vite
```

```sh [pnpm]
pnpm init
pnpm add @scopedb/scopeview
pnpm add --save-dev vite
```

```sh [Bun]
bun init -y
bun add @scopedb/scopeview
bun add --dev vite
```

:::

### Save the source files

Use the files directly below your chart. For component details, choose **Docs** or open [metric charts](chart-component.md), [trace timeline](trace-component.md) or [flame graph](flame-component.md). Copy all three source tabs from the same example into the project directory:

```text
scopeview-example/
  index.html
  chart.js
  data.json
  package.json
```

Keep the module script and styles from **index.html**. **chart.js** imports **data.json** and exports the document; **index.html** registers and mounts its component. Vite resolves the package and JSON imports when serving or building the application.

### Start and build

From the project directory, start the development server:

::: code-group

```sh [npm]
npx vite --host 127.0.0.1
```

```sh [pnpm]
pnpm exec vite --host 127.0.0.1
```

```sh [Bun]
bunx vite --host 127.0.0.1
```

:::

Open the local HTTP URL printed by Vite. Opening **index.html** directly or serving these source files with a plain static server does not resolve the package and JSON imports.

To build the application and preview the resulting **dist/** directory:

::: code-group

```sh [npm]
npx vite build
npx vite preview --host 127.0.0.1
```

```sh [pnpm]
pnpm exec vite build
pnpm exec vite preview --host 127.0.0.1
```

```sh [Bun]
bunx vite build
bunx vite preview --host 127.0.0.1
```

:::

For an HTML file that includes its data and renderer and opens offline, use [HTML export](embedding.md).

## Copy and adapt

The gallery uses optional Web Components with built-in controls and details. Their source pages explain how to save the three example files and replace the supplied snapshot:

- [Metric charts](chart-component.md): tabular charts, 2D heatmaps, ranked lists with sparklines/links, and composite KPI scalars.
- [Trace timeline](trace-component.md): span timing and hierarchy navigation.
- [Flame graph](flame-component.md): weighted call trees and source inspection.

The same document families work with the [headless API](headless.md), where your application supplies the surrounding controls. Use [HTML export](embedding.md) for an offline chart page.
