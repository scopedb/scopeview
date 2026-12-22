import type { ChartFieldInput as Field } from '../data/result.js';
import type { ChartSpecInput as Spec } from '../families/metrics/spec.js';
import type { ResultSemantics as Semantics } from '../data/semantics.js';
declare const resultBrand: unique symbol;
export interface Snapshot {
  readonly [resultBrand]: true;
  readonly scope: string;
  readonly revision: string;
}
export interface SnapshotOptions {
  /** Stable dataset identity, including the query context. Not a credential. */
  scope: string;
  /** Opaque source version. Equality only, never lexical ordering. */
  revision: string;
  semantics?: Semantics<Field>;
  /** Physical unit. Display scaling and formatting do not change the original value. */
  units?: readonly { field: Field; unit: string }[];
}

export type ViewNode =
  | {
      id: string;
      kind: 'group';
      direction: 'row' | 'column';
      children: readonly ViewNode[];
    }
  | { id: string; kind: 'text'; text: string }
  | { id: string; kind: 'chart'; source: string; spec: Spec; linkTime?: string }
  | {
      id: string;
      kind: 'table';
      source: string;
      fields: readonly Field[];
      linkTime?: string;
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
