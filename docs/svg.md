---
description: Export a chart or composed view to a static SVG in Node or a browser.
---

# SVG export

Use SVG for a static figure. To preserve interactive inspection for one document, use [HTML export](embedding.md). To try the composed exporter, change **Theme** in the [playground](playground.md) and choose **Download SVG**.

## One document

Save this as `export.mjs` alongside a [chart document](data.md) named `chart.json`. Run `node export.mjs` with Node.js 24+ and `@scopedb/scopeview` installed.

```js
import { writeFile } from 'node:fs/promises';
import { renderDocumentToSvg } from '@scopedb/scopeview/svg';
import chart from './chart.json' with { type: 'json' };

const svg = renderDocumentToSvg(chart, { width: 800, height: 360, theme: 'light' });
await writeFile('chart.svg', svg);
```

## Composed view

The [composed view API](composition.md) exports the same bound view that the browser displays. After a successful update, read `ui.current` and `ui.theme` so the export matches the new data. Use the following line inside the update handler in [Inspect and update](composition.md#inspect-and-update). For a server render, pass the result of `bind` and a host theme directly.

```ts
const currentSvg = renderViewToSvg(ui.current, { width: 960, height: 300, theme: ui.theme });
```

Both dimensions are required. SVG uses a fixed layout and reserves space for all table rows. If the exporter reports insufficient height, increase it or bind a smaller result. Supply an explicit light or dark [theme](styling.md) for reproducible colors. Browser selection, focus and tooltips are transient. They are omitted from the file.
