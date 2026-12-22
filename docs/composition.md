---
description: Build a linked chart and table from a snapshot, update the data and inspect an exact time bucket.
---

# Composed views

In the [playground](playground.md), choose **13:00 UTC**, then **Load final counts**. The value moves from 91 to 295 while the same hour stays selected. This guide builds that example. For one chart with its data included, use [getting started](getting-started.md).

## Install the preview

<p v-if="$frontmatter.previewDownload"><a :href="$frontmatter.previewDownload" download="scopeview.tgz">Download scopeview.tgz</a> for this preview. Save the file in a new folder.</p>

Use Node.js 24+. The registry version 0.4.0 lacks `/browser`. If you have this development checkout, you can also build the tarball at its root with `pnpm install --frozen-lockfile` followed by `pnpm pack --out scopeview.tgz`. Install the file by path even if its version matches a registry release.

Run these commands in the folder containing `scopeview.tgz`.

```sh
npm init -y
npm install ./scopeview.tgz
npm install --save-dev vite typescript
```

Save this as `index.html`.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Checkout requests</title>
  </head>
  <body>
    <script type="module" src="./main.ts"></script>
  </body>
</html>
```

Copy **main.ts** from the [playground](playground.md) into the same folder. Run `npx vite --host 127.0.0.1` and open the printed address. The example mounts a chart and table, logs selections and prints an SVG string. It reproduces the current settings without the playground controls.

## Separate layout and data

The example calls `snapshot(result, options)` to validate and copy the rows. The scope identifies the query context and the revision identifies this particular result. The layout can now refer to `requests` by name. A chart maps columns to visual roles. A table chooses the columns to display. Both use `linkTime: 'hour'` with the same one-hour interval.

<<< ../examples/investigation.ts

The repository example imports the local source. The playground substitutes the public package import for you. Keep any [theme](styling.md#themes) in the host. This lets the same layout work in a dark console and a light report.

## Inspect and update

Start with **Line** and the partial counts in the playground and append this to `main.ts`. Select 13:00 before pressing the new button. Observe the raw timestamp and the change from `partial` to `observed` in the console.

```ts
const at = Date.parse('2026-05-04T13:00:00Z');
const button = document.body.appendChild(document.createElement('button'));
button.textContent = 'Load final counts';
button.onclick = async () => {
  console.log(ui.current.readTime('events', at));
  const next = investigation(true, 'line');
  if (await ui.update(next.view)) {
    console.log(ui.current.readTime('events', at));
    console.log(renderViewToSvg(ui.current, { width: 960, height: 300, theme: ui.theme }));
  }
};
```

Keep the same node IDs, scope, bucket field and interval to follow the selection across revisions. Use a new scope when the tenant or filter changes. Call `ui.dispose()` when removing the host.

## Next steps

Use the [View API](view-api.md) for limits, status values and update behavior. [Agent handoff](agents.md) covers validation of an external layout. [SVG export](svg.md) uses the same bound view on the server.
