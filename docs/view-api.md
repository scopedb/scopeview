---
description: Snapshot, ViewSpec, bind, readTime, mount and renderViewToSvg reference for the preview build.
---

# View API

Use the [preview setup](composition.md#install-the-preview). The root entry works without a DOM. Only import `/browser` on the client. The [playground](playground.md) exposes runnable code, the layout JSON and a table reading.

## snapshot

`snapshot(result, { scope, revision, semantics?, units? })` validates and copies a [result](data.md) with fields and rows. Keep numeric cells as strings and SQL NULL as `null`. Each snapshot accepts up to 10,000 rows, 64 columns and 100,000 cells. A scope is a stable dataset identity. Revisions are opaque strings. Compare them for equality only. Optional units are entries of the form `{ field, unit }` for distinct numeric fields.

## parseViewSpec and bind

`parseViewSpec(input)` returns a validated `{ version: 1, root }` tree. Each node needs a unique string `id`. Use at most 64 nodes across eight levels, including the root.

| Kind    | Required properties                        | Purpose                                      |
| ------- | ------------------------------------------ | -------------------------------------------- |
| `group` | `direction` and nonempty `children`        | Place children in a `row` or `column`        |
| `text`  | `text`                                     | Display plain text                           |
| `chart` | `source` and metric `spec`                 | Map fields to a metric chart or big number   |
| `table` | `source` and nonempty `fields`             | Project ordered columns into a table         |

`bind(spec, { requests: snapshotHandle })` validates the tree and resolves fields against the supplied aliases. Missing aliases or incompatible fields throw. Use standalone [trace](trace-component.md) and [profile](flame-component.md) documents for hierarchies.

For linked selections give chart and table nodes the same optional `linkTime` string. Each needs a bucketed time field with the same `intervalMs`. Use a line, area or bar chart with the timestamp on x. Bucket starts align to UTC epoch multiples of the interval. The browser wraps rows on narrow hosts and pages tables in groups of 100 rows.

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

`mount(host, view, { theme?, onSelect? })` from `@scopedb/scopeview/browser` returns a mounted view. Its `current` property exposes the bound view. Click any cell of a row or select a plot value. Escape inside the view clears the selection. Host controls can call `ui.clearSelection()` to do the same. `onSelect` receives a reading or `null`. Read `current` again after replacement to obtain fresh values for a retained selection.

- `await ui.update(next)` returns true when the view is current. A superseded or disposed update returns false. A rejected replacement leaves the previous view intact.
- Assign `ui.theme` to replace the entire [theme](styling.md#themes) without changing the data.
- Call `ui.dispose()` to release the mounted view.

For static output, use [renderViewToSvg](svg.md) from `@scopedb/scopeview/svg`.
