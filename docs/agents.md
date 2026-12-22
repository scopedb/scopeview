---
description: Let an agent propose a ViewSpec using logical source names while the host controls data access and rendering.
---

# Agent handoff

A console and an agent can use the same [View API](view-api.md). The host owns the query, data access, theme and rendering. The agent can propose a layout using a source alias and a list of allowed fields. Use the [preview build](composition.md#install-the-preview) for this workflow.

## Send a small contract

For the [playground](playground.md) example, give the agent this task.

> Return only a version 1 ViewSpec. Show hourly requests as a line and a table in a row. Use source requests, with Hour (timestamp, UTC hourly buckets) and Requests (number). Link the two selections using linkTime hour. Give every node a unique id. Include no rows, URLs or styles.

One possible response is below. Select **ViewSpec** in the playground to compare it with the active chart.

```json
{
  "version": 1,
  "root": {
    "id": "report", "kind": "group", "direction": "row",
    "children": [
      {
        "id": "trend", "kind": "chart", "source": "requests", "linkTime": "hour",
        "spec": { "visualization": "line", "encoding": { "x": "Hour", "y": ["Requests"] } }
      },
      {
        "id": "events", "kind": "table", "source": "requests", "linkTime": "hour",
        "fields": ["Hour", "Requests"]
      }
    ]
  }
}
```

## Bind only allowed data

Before calling `snapshot`, restrict rows and columns to the audience. A layout can request any field in a supplied snapshot. Treat source aliases as names, never as credentials or query text. The function below accepts an already filtered snapshot. Reject malformed JSON or binding errors before updating the screen.

```ts
import { parseViewSpec, type Snapshot } from '@scopedb/scopeview';

export function accept(answer: string, requests: Snapshot) {
  const spec = parseViewSpec(JSON.parse(answer));
  return bind(spec, { requests });
}
```

To run both paths, append the function above and this block to the [playground main.ts](playground.md). The example already imports `bind`. The first call uses the example layout. The second simulates a proposed layout with an unauthorized source. Check the console for the status and the correction. The existing view remains mounted.

```ts
const sample = investigation(false, 'line');
const answer = JSON.stringify(sample.spec);
const accepted = accept(answer, sample.requests);
console.log(accepted.readTime('events', Date.parse('2026-05-04T13:00:00Z'))?.status);
const invalid = JSON.parse(answer);
invalid.root.children[0].source = 'private';
try {
  accept(JSON.stringify(invalid), sample.requests);
} catch (error) {
  // Keep the detailed diagnostic local. Send only the correction.
  console.warn(error);
  console.log('Use only the requests source.');
}
```

You can also try **ViewSpec → Test invalid source** in the [playground](playground.md). Binding fails at `root.children[0].source`.

## Check the answer

For a time-specific question, use `view.readTime('events', Date.parse('2026-05-04T13:00:00Z'))`. Check the status and revision before quoting the count. In the example, 91 is partial and 295 is the final observation. Only share the permitted part of a reading. [Reading statuses](view-api.md#readtime) distinguish a declared gap from unknown coverage.

For a single self-contained document, the [CLI](cli.md) can validate and export it directly. Its document schema does not validate a composed ViewSpec.
