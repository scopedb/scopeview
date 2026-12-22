---
description: Choose a single chart, a linked view or a report and find its working example.
---

# Overview

ScopeView turns a set of observations into an interactive chart or a static figure. Your application supplies the data and decides who can see it. The library handles layout, drawing and inspection. It ships ESM and TypeScript declarations with no runtime npm dependencies.

## Choose a starting point

| Goal                         | Try it                                                         | Use in your application                    |
| ---------------------------- | -------------------------------------------------------------- | ------------------------------------------ |
| Plot one metric              | [Chart gallery](examples.md)                                   | [Getting started](getting-started.md)      |
| Inspect spans or call stacks | [Traces](trace-component.md) or [profiles](flame-component.md) | [Headless API](headless.md)                |
| Link a chart and table       | [View playground](playground.md)                               | [Composed views](composition.md) · Preview |
| Accept an agent layout       | [Agent handoff](agents.md)                                     | [View API](view-api.md) · Preview          |
| Share a report               | [CLI example](cli-example.md)                                  | [HTML](embedding.md) or [SVG](svg.md)      |

## Choose an interface

**Single chart.** A v1 [document](data.md) includes its own data. Use a [headless factory](headless.md) if you own titles, legends and controls, or a [Web Component](api.md) for built-in controls. Choose an [import by chart family](charts.md) to keep the browser bundle small.

**Composed view.** A v1 `ViewSpec` names sources and describes a layout. Your code supplies each source separately as a snapshot. The browser and SVG exporter share the bound view. Use the [preview build](composition.md#install-the-preview) for these APIs.

## Documents and readings

Keep numeric strings intact through transport. A chart can fit a trend to pixels while reporting an exact original value. A real `"0"`, a SQL `null` and a missing hour mean different things. Declare which intervals are gaps and when a bucket is still filling. The [playground](playground.md) shows how a provisional drop disappears after the final update.

## Start building

Follow [getting started](getting-started.md) to mount and dispose a chart. See [frameworks](frameworks.md) for lifecycle wrappers and [styling](styling.md) for themes, fonts and host sizes.
