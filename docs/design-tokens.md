# Design tokens

ScopeView shares one token source across metric charts, traces, profiles and HTML values. Use public CSS variables for host customization.

## Consume tokens

```ts
import { SCOPEVIEW_DESIGN_TOKENS, CHART_TOKENS } from '@scopedb/scopeview/tokens';

const reading = SCOPEVIEW_DESIGN_TOKENS.component.tooltip.fontSize;
const labelSize = CHART_TOKENS.labelSize;
console.log(reading.css, labelSize);
```

`SCOPEVIEW_DESIGN_TOKENS` contains the typed catalog. `CHART_TOKENS` contains resolved numeric constants. The authoring JSON is available at `@scopedb/scopeview/tokens.json`. These entries are DOM-free; importing metadata does not register elements.

A leaf's `css` field names a public custom property. A `runtime` field generates a numeric constant and does not imply a CSS override. Foundation tokens have neither. The catalog is a read-only description, not a runtime theme setter. See [styling](styling.md) for host use.

## Shared roles

| Role                        | Public names or catalog group                                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Categorical identity        | `--color-chart-series-1` through `-10`, with `-line` variants                                                                 |
| Status/severity             | `--color-chart-semantic-ROLE`, with `-line` variants                                                                          |
| Outcomes (KPI deltas)       | `--color-chart-outcome-good`, `-bad`, `-neutral`                                                                              |
| Surfaces and text           | `semantic.surface`, `semantic.text`, `semantic.border`                                                                        |
| Rulers, annotations, leaders | `component.axis`, `component.annotation`, `component.donut.leaderStroke` (`--color-chart-leader`)                            |
| Hover, selection and ranges | `component.inspection`                                                                                                        |
| Compact readings            | `component.tooltip`                                                                                                           |
| Headless density            | `component.report`                                                                                                            |
| Entity labels and contours  | `component.hierarchy`                                                                                                         |
| Absence and dash patterns   | `--color-chart-absence-{gap,hatch,border,partial,omitted}`, `--scope-chart-dash-{absence,context,series,guide}`               |
| Heatmap scales & missing    | `--color-chart-heatmap-seq-{low,mid,high}`, `--color-chart-heatmap-div-{low,low-mid,mid,high-mid,high}`, `--color-chart-heatmap-missing-{fill,border}` |
| Inline sparklines           | `component.sparkline` (geometry, stroke, dot radius and gap)                                                                  |

Categorical slots represent identity, not a numeric gradient. Status colors have fixed meanings, with `--color-chart-semantic-info` using a dedicated cyan hue (`#0891b2` light / `#22b3d4` dark, line `#04718d` / `#58d4f0`) distinct from both `--color-chart-series-1` blue and `--color-chart-series-2` teal, and `--color-text-danger` aliasing `--color-chart-semantic-error-line` as one canonical error scale. KPI outcome colors remain separate from error severity, timeline annotations default to neutral structure ink, and action/focus color remains separate from neutral selection. CSS uses native `light-dark()` against the view's selected scheme.

## Contrast verification

Every text, label, outcome, semantic status, and categorical series token is audited automatically across both light and dark themes by `pnpm tokens:contrast` (`scripts/check-contrast.mjs`), which also runs during `pnpm tokens:generate` and `pnpm check` (CI). Text, outcome, and `-line` stroke roles enforce WCAG 2.1 AA `>= 4.5:1` contrast against their target surfaces, non-text fill roles enforce `>= 3.0:1`, `semantic-critical` maintains at least the salience of `semantic-error` in both themes, and `semantic-info` preserves `>= 25` CIE76 ΔE separation from both `series-1` blue and `series-2` teal.

The exported catalog contains the complete palette. To change the library defaults, follow [token maintenance](../development/design-tokens.md).
