---
description: Snapshot, ViewSpec, bind, readTime, mount and renderViewToSvg reference for composed views.
---

# View API

Start with [installation](composition.md#install). The root entry works without a DOM. Only import `/browser` on the client. The [playground](playground.md) exposes runnable code, the layout JSON and a table reading.

## snapshot

`snapshot(result, { scope, revision, semantics?, units? })` validates and copies a [result](data.md) with fields and rows. Keep numeric cells as strings and SQL NULL as `null`. Each snapshot accepts up to 10,000 rows, 64 columns and 100,000 cells. A scope is a stable dataset identity. Revisions are opaque strings. Compare them for equality only. Optional `units` entries configure distinct numeric fields with `{ field, unit }` or full quantity formatting (`unitFamily`, `divisor`, `decimals`). Use `{ field: "bytes", unitFamily: "bytes-iec", decimals: 1 }` for automatic scaling or `{ field: "cpu", unit: "cores", decimals: 3 }` for fixed precision. With no unit family, specifying decimals alone uses a divisor of 1. Original cells remain exact.

## parseViewSpec and bind

`parseViewSpec(input)` returns a validated `{ version: 1, root }` tree. Each node needs a unique string `id`. Use at most 64 nodes across eight levels, including the root.

| Kind    | Required properties                        | Purpose                                                           |
| ------- | ------------------------------------------ | ----------------------------------------------------------------- |
| `group` | `direction` and nonempty `children`        | Place children in a `row` or `column`                             |
| `grid`  | nonempty `children` (optional `columns`)   | Pack children into a 1–12 column responsive Bento grid (`span`)   |
| `text`  | `text`                                     | Display plain text                                                |
| `chart` | `source` and metric `spec`                 | Map fields to a metric chart or big number (`title`, `options`, `legend`, `height`) |
| `table` | `source` and nonempty `fields`             | Project ordered columns into a table (`title`, `barFields`)       |

`bind(spec, { requests: snapshotHandle })` validates the tree and resolves fields against the supplied aliases. Missing aliases or incompatible fields throw. Chart nodes accept an agent-safe subset of metric options (`stack`, `yAxis`, `thresholds`, `annotations`, `compare`, `seriesOrder`, `seriesLimit`, `seriesMarks`, `timeZone`, `labels`, `orientation`, `colors`) while rejecting URL or host-control options such as `rowLinks` and `interactive`. Use standalone [trace](trace-component.md) and [profile](flame-component.md) documents for hierarchies.

For linked selections give chart and table nodes the same optional `linkTime` string. Each panel needs a bucketed time field and keeps its own `intervalMs`. Use a line, area or bar chart with the timestamp on x. Bucket starts align to UTC epoch multiples of the interval.

A selection links by the start of the source bucket, clipped to its own query window. Each peer reads its bucket containing that instant. For example, selecting 12:00:41 on a one-second chart selects 12:00:40 on a ten-second chart and 12:00 on a minute table. Peers outside their window clear the selection. Gaps and unknown coverage stay explicit. Brushing snaps to the source chart’s interval.

The browser wraps rows on narrow hosts, collapses `grid` tracks to one column below `640px` container width, and pages tables in groups of 100 rows.

## readTime

Call `view.readTime(nodeId, epochMilliseconds)` on a bound view. Supply an integer timestamp inside a bucket. The interval includes its start and excludes its end. Outside the declared window the call returns `null`. Invalid timestamps and nodes without a bucket axis throw.

| Status     | Meaning                                       | Returned data       |
| ---------- | --------------------------------------------- | ------------------- |
| `observed` | At least one row, including zero or SQL NULL  | `fields` and `rows` |
| `partial`  | Rows exist beyond the completeness boundary   | `fields` and `rows` |
| `gap`      | No row in a declared gap                      | No rows property    |
| `unknown`  | No row and no declared gap                    | No rows property    |

Readings carry the node, source alias, scope, revision and time interval. A chart reading can include **all source columns**. A table reading uses its projected fields. Limit sensitive columns before creating the snapshot.

## mount

`mount(host, view, { theme?, surface?, refreshing?, onSelect?, onRangeSelect?, onCursorChange?, onPendingChange? })` from `@scopedb/scopeview/browser` returns a mounted view. Its `current` property exposes the bound view. Set `surface: 'cards'` to frame panels with hairline borders. Click any cell of a row or select a plot value. Escape inside the view clears the selection. Host controls can call `ui.clearSelection()` to do the same. `onSelect` receives a reading or `null`, `onCursorChange` reports synchronized hover timestamps across `linkTime` peers, and `onRangeSelect` reports bucket-snapped Brush-to-Zoom ranges. A chart pin follows the visible series and uses their tooltip formatting. The selection callback returns the source rows of the visible target or the clicked table row. Use `ui.current.readTime(nodeId, at)` for the entire bucket, including hidden series, or to read a retained selection after refresh.

- `await ui.update(next, { deferWhileInspecting? })` returns true when the view is current. When the tree topology is unchanged, charts and tables reconcile in place while preserving `<canvas>` nodes and hidden legend series. With `deferWhileInspecting: true`, background refreshes wait until the user stops hovering or brushing (`ui.pendingUpdate`, `ui.flushPending()`, `onPendingChange`). A superseded or disposed update returns false. A rejected replacement leaves the previous view intact.
- Assign `ui.refreshing` to toggle a non-blocking 2px progress bar without clearing rendered frames.
- Assign `ui.theme` to replace the entire [theme](styling.md#themes) without changing the data.
- Call `ui.dispose()` to release the mounted view.

For static output, use [renderViewToSvg](svg.md) from `@scopedb/scopeview/svg`.
