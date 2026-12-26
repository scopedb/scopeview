import type { ChartFieldInput as Field } from '../data/result.js';
import type { ResultSemantics as Semantics } from '../data/semantics.js';
import type { UnitFamily } from '../data/unit-format.js';
import type { LegendColumn } from '../families/component-options.js';
import type { ChartOptions } from '../families/metrics/parse.js';
import type { ChartSpecInput as Spec } from '../families/metrics/spec.js';
declare const resultBrand: unique symbol;
export interface Snapshot {
  readonly [resultBrand]: true;
  readonly scope: string;
  readonly revision: string;
}
/** Physical unit or display conversion attached by the host to a numeric snapshot field. */
export interface SnapshotUnit {
  field: Field;
  unit?: string;
  divisor?: string;
  decimals?: number;
  unitFamily?: UnitFamily;
}
export interface SnapshotOptions {
  /** Stable dataset identity, including the query context. Not a credential. */
  scope: string;
  /** Opaque source version. Equality only, never lexical ordering. */
  revision: string;
  semantics?: Semantics<Field>;
  /** Physical unit or display policy. Display scaling and formatting never alter original cells. */
  units?: readonly SnapshotUnit[];
}

/** Safe, agent-validatable chart options accepted inside a composed ViewSpec chart node. */
export type ViewChartOptions<F = Field> = Pick<
  ChartOptions<F>,
  | 'colorStrategy'
  | 'colorScale'
  | 'midpoint'
  | 'lowSampleThreshold'
  | 'labels'
  | 'orientation'
  | 'colors'
  | 'stack'
  | 'annotations'
  | 'seriesOrder'
  | 'seriesLimit'
  | 'thresholds'
  | 'seriesMarks'
  | 'compare'
  | 'yAxis'
  | 'timeZone'
  | 'waterfallTotals'
  | 'waterfallPolarity'
  | 'locale'
>;

export type ViewLegendOption = boolean | readonly LegendColumn[];

export type ViewNode =
  | {
      id: string;
      kind: 'group';
      direction: 'row' | 'column';
      children: readonly ViewNode[];
      span?: number;
    }
  | {
      id: string;
      kind: 'grid';
      /** Track count (`1..12`, default `12`). Direct children declare `span` in `1..columns`. */
      columns?: number;
      children: readonly ViewNode[];
      span?: number;
    }
  | { id: string; kind: 'text'; text: string; span?: number }
  | {
      id: string;
      kind: 'chart';
      source: string;
      spec: Spec;
      linkTime?: string;
      title?: string;
      description?: string;
      /** Explicit plot height in CSS pixels (`96..1200`). */
      height?: number;
      /** Compact interactive legend below the plot (`true` defaults to `['last', 'avg', 'max']`). */
      legend?: ViewLegendOption;
      options?: ViewChartOptions;
      span?: number;
    }
  | {
      id: string;
      kind: 'table';
      source: string;
      fields: readonly Field[];
      /** Numeric columns rendered with subtle proportional background meters in browser views. */
      barFields?: readonly Field[];
      linkTime?: string;
      title?: string;
      description?: string;
      span?: number;
    };
export interface ViewSpec {
  version: 1;
  root: ViewNode;
}

export type Bindings = Readonly<Record<string, Snapshot>>;

export type Reading = {
  readonly node: string;
  readonly source: string;
  readonly scope: string;
  readonly revision: string;
  readonly interval?: { readonly start: number; readonly end: number };
} & (
  | {
      readonly status: 'observed' | 'partial';
      readonly rows: readonly (readonly (string | null)[])[];
      readonly fields: readonly Field[];
    }
  | { readonly status: 'gap' | 'unknown' }
);
export type TimeReading = Reading & {
  readonly interval: { readonly start: number; readonly end: number };
};
declare const viewBrand: unique symbol;
export interface BoundView {
  readonly [viewBrand]: true;
  /** For nodes with a declared bucket axis. UTC epoch ms. Outside the window returns null.
   * An unsupported target throws. Exact result cells, never sampled coordinates. */
  readTime(node: string, at: number): TimeReading | null;
}
