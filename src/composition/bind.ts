import type { ChartFieldInput, ChartFieldRef, ResultRow, ResultSet } from '../data/result.js';
import type { QuantityDisplay, ResultSemantics } from '../data/semantics.js';
import { parseResultTimestamp } from '../data/time.js';
import { resolveUnitFamily } from '../data/unit-format.js';
import { fail, object, text } from '../data/validation.js';
import { buildChartDataset } from '../families/metrics/dataset.js';
import { type CompiledChart, compileChartDocument } from '../families/metrics/document.js';
import {
  parseChartOptions,
  parseMetricSpec,
  parseResult,
  parseSemantics,
  ref
} from '../families/metrics/parse.js';
import { fieldRef } from '../families/metrics/spec.js';
import { parseViewSpec, within } from './spec.js';
import { type Leaf, viewPlans } from './store.js';
import type {
  Bindings,
  BoundView,
  Snapshot,
  SnapshotOptions,
  TimeReading,
  ViewNode,
  ViewSpec
} from './types.js';

interface Data {
  data: ResultSet;
  fields: ChartFieldRef[];
  semantics?: ResultSemantics;
  units: Map<number, QuantityDisplay>;
  timeIndex?: number;
  buckets?: Map<number, ResultRow[]>;
  charts: Map<string, CompiledChart>;
}
const datasets = new WeakMap<Snapshot, Data>();
function column(d: Data, input: ChartFieldInput, path: string) {
  const field = ref(input, path, d.data.fields);
  const index = d.fields.findIndex(
    (f) =>
      f.name === field.name && f.data_type === field.data_type && f.occurrence === field.occurrence
  );
  if (index < 0) fail(path, 'Unknown field reference.');
  return index;
}
function stamp(row: ResultRow, i: number) {
  const value = row[i];
  return value === null ? null : parseResultTimestamp(value);
}
/** Validate and copy the result once. Snapshots only expose opaque source identity. */
export function snapshot(result: ResultSet, options: SnapshotOptions): Snapshot {
  object(options, 'snapshot', ['scope', 'revision', 'semantics', 'units']);
  const scope = text(options.scope, 'snapshot.scope', true),
    revision = text(options.revision, 'snapshot.revision', true);
  const data = parseResult(result);
  const dataset = buildChartDataset(data);
  const fields = dataset.columns.map((c) => Object.freeze(fieldRef(dataset, c.id)));
  const semantics =
    options.semantics === undefined ? undefined : parseSemantics(options.semantics, fields);
  const d: Data = { data, fields, semantics, units: new Map(), charts: new Map() };
  const units = options.units === undefined ? [] : options.units;
  if (!Array.isArray(units) || units.length > fields.length)
    fail('units', 'Expected a bounded unit list.');
  for (const [i, u] of units.entries()) {
    const path = `units[${i}]`;
    const item = object(u, path, ['field', 'unit', 'divisor', 'decimals', 'unitFamily']);
    const index = column(d, item.field as ChartFieldInput, `${path}.field`);
    if (fields[index].data_type !== 'number' || d.units.has(index))
      fail(path, 'Expected a distinct numeric field.');
    if (
      item.unit === undefined &&
      item.divisor === undefined &&
      item.unitFamily === undefined &&
      item.decimals === undefined
    )
      fail(path, 'Expected unit, divisor, decimals or unitFamily.');
    if (item.divisor !== undefined && item.unitFamily !== undefined)
      fail(path, 'Specify either divisor or unitFamily, not both.');
    let divisor: string | undefined;
    if (item.divisor !== undefined) {
      divisor = text(item.divisor, `${path}.divisor`, true);
      if (!/^[1-9]\d*$/.test(divisor) || !Number.isFinite(Number(divisor)))
        fail(`${path}.divisor`, 'Expected a finite positive integer string.');
    }
    const unitFamily =
      item.unitFamily === undefined
        ? undefined
        : resolveUnitFamily(item.unitFamily, `${path}.unitFamily`);
    if (unitFamily !== undefined && item.unit !== undefined)
      fail(`${path}.unit`, 'unitFamily selects units automatically.');
    if (
      item.decimals !== undefined &&
      (!Number.isInteger(item.decimals) ||
        (item.decimals as number) < 0 ||
        (item.decimals as number) > 8)
    )
      fail(`${path}.decimals`, 'Expected an integer between 0 and 8.');
    // Precision without scaling uses the same fixed-point path as an explicit divisor.
    if (item.decimals !== undefined && !unitFamily) divisor ??= '1';
    const unit = item.unit === undefined ? undefined : text(item.unit, `${path}.unit`, true);
    d.units.set(index, {
      field: fields[index],
      ...(unit === undefined ? {} : { unit }),
      ...(divisor === undefined ? {} : { divisor }),
      ...(unitFamily === undefined ? {} : { unitFamily }),
      ...(item.decimals === undefined ? {} : { decimals: item.decimals as number })
    });
  }
  const time = semantics?.time;
  if (time) {
    const i = column(d, time.field, 'semantics.time.field');
    if (fields[i].data_type !== 'timestamp')
      fail('semantics.time.field', 'Expected timestamp field.');
    d.timeIndex = i;
    if (time.kind === 'buckets') {
      d.buckets = new Map();
      for (const [j, row] of data.rows.entries()) {
        const at = stamp(row, i);
        if (
          at === null ||
          at % time.intervalMs ||
          /[1-9]/.test(row[i]?.match(/\.(\d+)/)?.[1].slice(3) ?? '') ||
          (time.window && (at >= time.window.end || at + time.intervalMs <= time.window.start))
        )
          fail(`data.rows[${j}]`, 'Expected an aligned bucket in the window.');
        const group = d.buckets.get(at);
        if (group) group.push(row);
        else d.buckets.set(at, [row]);
      }
    }
  }
  const handle = Object.freeze({ scope, revision }) as Snapshot;
  datasets.set(handle, d);
  return handle;
}

function chartFor(d: Data, node: Extract<ViewNode, { kind: 'chart' }>) {
  const key = JSON.stringify([
    node.spec,
    node.options ?? null,
    node.title ?? null,
    node.description ?? null
  ]);
  const cached = d.charts.get(key);
  if (cached) return cached;
  const spec = parseMetricSpec(node.spec, d.data.fields);
  const time = d.semantics?.time;
  const timed =
    time &&
    'x' in spec.encoding &&
    ['bar', 'area', 'line'].includes(spec.visualization) &&
    column(d, spec.encoding.x, 'spec.encoding.x') === d.timeIndex;
  const values = Array.from(d.units.values());
  const parsedOptions = node.options ? parseChartOptions(node.options, d.data.fields) : undefined;
  const options = {
    ...parsedOptions,
    ...(values.length ? { values } : {}),
    ...(timed && parsedOptions?.timeZone === undefined ? { timeZone: 'UTC' } : {})
  };
  const chart = compileChartDocument({
    version: 1,
    data: d.data,
    spec,
    ...(node.title === undefined ? {} : { title: node.title }),
    ...(node.description === undefined ? {} : { description: node.description }),
    ...(timed ? { semantics: d.semantics } : {}),
    ...(Object.keys(options).length ? { options } : {})
  });
  // Keep only a small set of compiled mappings alive per reusable snapshot.
  if (d.charts.size >= 16) d.charts.delete(d.charts.keys().next().value!);
  d.charts.set(key, chart);
  return chart;
}
function bindLeaf(node: Leaf['node'], sources: Bindings): Leaf {
  const snapshot = Object.hasOwn(sources, node.source) ? sources[node.source] : undefined;
  const d = snapshot && datasets.get(snapshot);
  if (!snapshot || !d) fail('source', 'Expected an authorized snapshot.');
  const chart = node.kind === 'chart' ? chartFor(d, node) : undefined;
  const indices =
    node.kind === 'table'
      ? node.fields.map((field, i) => column(d, field, `fields[${i}]`))
      : d.fields.map((_, i) => i);
  let barIndices: Set<number> | undefined;
  if (node.kind === 'table' && node.barFields?.length) {
    const allowed = new Set(indices);
    barIndices = new Set();
    for (const [i, field] of node.barFields.entries()) {
      const idx = column(d, field, `barFields[${i}]`);
      if (!allowed.has(idx) || d.fields[idx].data_type !== 'number')
        fail(`barFields[${i}]`, 'Expected a visible numeric table column.');
      barIndices.add(idx);
    }
  }
  const dataset = buildChartDataset(d.data);
  const columns = indices.map((index) => {
    const field = d.fields[index],
      display = d.units.get(index);
    const inline = display?.unitFamily || display?.divisor;
    const unitLabel = display?.unit && !inline ? ` (${display.unit})` : '';
    return {
      index,
      field,
      label: dataset.columns[index].label + unitLabel,
      ...(inline ? { display } : {})
    };
  });
  const time = chart ? chart.document.semantics?.time : d.semantics?.time;
  const step = time?.kind === 'buckets' ? time.intervalMs : undefined;
  const at = (row: ResultRow) => (step ? stamp(row, d.timeIndex!) : null);
  if (node.linkTime && !step) fail('linkTime', 'Expected a bucketed time axis.');
  return {
    node,
    snapshot,
    chart,
    columns,
    ...(barIndices ? { barIndices } : {}),
    step,
    timeField: step ? d.fields[d.timeIndex!] : undefined,
    window: time?.window,
    rows: d.data.rows,
    at,
    reading(rows) {
      const start = rows.length ? at(rows[0]) : null;
      const interval = start !== null && step ? { start, end: start + step } : undefined;
      const partial =
        interval &&
        time?.kind === 'buckets' &&
        time.completeThrough !== undefined &&
        interval.end > time.completeThrough;
      return {
        node: node.id,
        source: node.source,
        scope: snapshot.scope,
        revision: snapshot.revision,
        ...(interval ? { interval } : {}),
        status: partial ? 'partial' : 'observed',
        fields: columns.map((c) => c.field),
        rows: rows.map((row) => indices.map((i) => row[i]))
      };
    }
  };
}
function read(leaf: Leaf | undefined, at: number): TimeReading | null {
  if (!leaf?.step) fail('node', 'Expected a node with a bucketed time axis.');
  if (!Number.isSafeInteger(at) || Math.abs(at) > 8.64e15)
    fail('at', 'Expected epoch milliseconds.');
  const d = datasets.get(leaf.snapshot)!;
  const time = d.semantics!.time!;
  if (time.kind !== 'buckets') fail('node', 'Expected buckets.');
  if (time.window && (at < time.window.start || at >= time.window.end)) return null;
  const start = Math.floor(at / leaf.step) * leaf.step,
    end = start + leaf.step;
  const interval = { start, end };
  const rows = d.buckets!.get(start);
  if (rows) return { ...leaf.reading(rows), interval };
  const gap = time.gapIntervals?.some((g) => g.start < end && start < g.end);
  return {
    node: leaf.node.id,
    source: leaf.node.source,
    scope: leaf.snapshot.scope,
    revision: leaf.snapshot.revision,
    interval,
    status: gap ? 'gap' : 'unknown'
  };
}
/** Bind an owned description to explicit, host-authorized result versions. */
export function bind(spec: ViewSpec, sources: Bindings): BoundView {
  const { root } = parseViewSpec(spec);
  object(sources, 'sources');
  const leaves = new Map<string, Leaf>();
  function visit(node: ViewNode, path: string) {
    if (node.kind === 'group' || node.kind === 'grid') {
      for (const [i, child] of node.children.entries()) visit(child, `${path}.children[${i}]`);
      return;
    }
    if (node.kind === 'text') return;
    leaves.set(
      node.id,
      within(path, () => bindLeaf(node, sources))
    );
  }
  visit(root, 'root');
  const view = Object.freeze({
    readTime: (id: string, at: number) => read(leaves.get(id), at)
  }) as BoundView;
  viewPlans.set(view, { root, leaves });
  return view;
}
