---
title: Trace timeline
description: Inspect span timing with the optional scope-trace component.
pageClass: component-page
---

# Trace timeline

`<scope-trace>` displays span timing, hierarchy, viewport controls and pinned details. The lightweight [`createTrace`](headless.md) factory accepts the same document.

<ChartDemo component="trace" show-code />

## Copy the example

Follow [Run an example](examples.md#run-an-example) for project setup and the development server. Save this example's **index.html**, **chart.js** and **data.json** together. Replace the span array in **data.json**; keep the trace document's configuration in **chart.js**. The mount file includes a custom toolbar. Remove its `slot="toolbar"` content to use the built-in controls.

Each span needs `id`, `name`, `startTimeNs` and `endTimeNs`. Nanoseconds are integer strings. Use `parentId` for parentage, `service` for color identity, optional `kind` (`'internal' | 'server' | 'client' | 'producer' | 'consumer'`), `status: 'error'` and `statusMessage` for failures, optional `events` (`{ timeNs, name, status?, attributes? }[]`) for in-span checkpoints or exceptions, optional `phases` (`{ name, startTimeNs, endTimeNs, kind? }[]`) for multi-phase network or query-stage sub-bars inside a row, and optional document `markers` (`{ timeNs, label, description?, tone? }[]`) for vertical reference lines such as TTFB or SLO budgets. Set `options: { layout: 'waterfall' }` for a parent-child DFS indented waterfall with automatic `bigint` critical-path highlighting, uncovered self-time vs child-wait bar slices (`showSelfTime`), clickable `▸`/`▾` disclosure chevrons, and unclipped duration readings, or omit `layout` for the compact depth-packed `'lanes'` timeline. Set `options.colorBy` to `'service'` (default), `'status'`, or `'selfTime'`, and `options.minimap` (`'auto'` default, `true`, or `false`) for the zoomed overview strip. Use the built-in toolbar filter (or `searchHierarchy(compiled, query)` with plain text or structured predicates such as `status:error`, `service:storage`, `critical:true`, `duration:>50ms`) and `summarizeTrace(compiled)` for service self-time and critical-path attribution. See [trace documents](data.md#trace-documents) for exact timing, warnings and limits.

## Read and navigate

Hover for the compact duration reading; click or press Enter to pin complete details below the controls. Double-click any span to zoom its interval across the full width (double-click again or press `0` to reset); when zoomed, click or drag the top minimap strip to scrub across the trace. Click `▸`/`▾` in the waterfall tree column to collapse or expand subtrees. Press `/` to focus the filter input (`Enter` / `Shift+Enter` steps across matches). Arrow keys inspect and Home/End jump; Escape dismisses. Drag pans, Ctrl/Command-wheel zooms, and the toolbar offers zoom/reset actions. The component scrolls rows when the hierarchy exceeds its height.

To reveal an initial span, register a one-time ready listener before assigning the document:

```ts
import type { ScopeTraceElement } from '@scopedb/scopeview/element';

export function revealSpan(chart: ScopeTraceElement, id: string) {
  chart.addEventListener('scope-ready', () => chart.focusNode(id, { pin: true }), { once: true });
}
```

Inspection events contain original spans in `detail.sources`. Uncovered time reflects supplied direct children, so partial traces cannot establish complete exclusive time. See [component API](api.md) for viewport/collapse methods and [view state](view-state.md) for preserving a reading across updates.
