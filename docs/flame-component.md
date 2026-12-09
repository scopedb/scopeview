---
title: Flame graph
description: Inspect weighted call trees with the optional scope-flame component.
pageClass: component-page
---

# Flame graph

`<scope-flame>` displays weighted call trees with navigation and pinned details. The lightweight [`createFlame`](headless.md) factory accepts the same document.

<ChartDemo component="flame" show-code />

## Copy the example

Follow [Run an example](examples.md#run-an-example) for project setup and the development server. Save this example's **index.html**, **chart.js** and **data.json** together. Replace the frames in **data.json**, and set their unit in **chart.js**. The mount file includes a replaceable toolbar.

## Supply self weights

Each frame needs `id`, `name` and a non-negative integer-string `selfWeight`. Supply **self weights**, not inclusive totals: ScopeView adds descendants to determine each frame's width. Use `parentId` to connect the tree, `unit` for its weight unit (such as samples or bytes), and optional `baselineSelfWeight` to render a differential flame graph colored on ScopeView's theme-aware rose/emerald diverging scale with inline `±%` labels and exact baseline/delta readings. Set `options: { orientation: 'flame' }` for bottom-up call stacks or omit it for top-down `'icicle'` trees. Set `options.sort: 'heavy'` for Left-Heavy sorting by inclusive weight, `options.mergeSiblings: true` to merge identical sibling call frames, and `options.colorBy` to `'auto'` (default: `'diff'` when baseline weights exist, otherwise `'package'` grouping by directory/module prefix), `'package'`, `'name'`, `'self'` (self-weight hotspot intensity), or `'diff'`. Use `profileFromFolded(folded, { baselineFolded? })` to import `perf`/`pprof` folded stacks in one call, `summarizeProfile(compiled)` for Top Self/Total symbol hotspots and regressions, and `searchHierarchy(compiled, query)` (supporting structured filters like `pkg:storage`, `share:>5%`, `delta:>0`) to compute matched weight share. See [profile documents](data.md#profile-documents).

Root widths partition the total supplied weight. Collapsing changes visibility without changing weight; zero-weight frames retain keyboard readings.

## Read and navigate

Hover shows self weight, inclusive weight, share of the supplied profile, and cross-stack totals when a symbol appears across multiple call branches while outlining visible peer frames of the same function. Double-click any frame to zoom its call subtree to full width (double-click again or press `0` to reset) and scrub the top minimap overview when zoomed. Press `/` to filter frames and step across matches. Click or Enter pins details below the controls; drag pans and Ctrl/Command-wheel zooms.

To reveal an initial frame, register before assigning its document:

```ts
import type { ScopeFlameElement } from '@scopedb/scopeview/element';

export function revealFrame(chart: ScopeFlameElement, id: string) {
  chart.addEventListener('scope-ready', () => chart.focusNode(id, { pin: true }), { once: true });
}
```

Inspection events contain the original frames in `detail.sources`. See [component API](api.md) for disclosure and navigation controls, [view state](view-state.md) for persistence, and [styling](styling.md) for appearance.
