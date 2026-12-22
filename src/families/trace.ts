import {
  hierarchy,
  documentHeader,
  entity,
  list,
  object,
  integer,
  text,
  fail,
  visibleSources,
  ratio,
  attributes,
  formatInteger,
  formatNanoseconds,
  ENTITY_LIMITS,
  type Entity,
  type EntityDocument,
  type EntityOptions,
  type Hierarchy,
  type HierarchyIssue
} from './hierarchy/model.js';
import {
  createView,
  layoutHierarchy,
  entityPaint,
  lazyInteraction,
  type HierarchyItem,
  type HierarchyMarker,
  type HierarchySubSegment,
  type HierarchyView
} from './hierarchy/layout.js';
import type { ChartScene, MeasureText, InspectionRow } from '../core/scene.js';
import type { ViewportState } from '../core/viewport.js';

export type TraceStatus = 'unset' | 'ok' | 'error';
export type TraceSpanKind = 'internal' | 'server' | 'client' | 'producer' | 'consumer';
export type TracePhaseKind =
  'queue' | 'connect' | 'tls' | 'send' | 'wait' | 'receive' | 'compute' | 'io';

export interface TraceSpanEvent {
  readonly timeNs: string;
  readonly name: string;
  readonly status?: TraceStatus;
  readonly attributes?: Readonly<Record<string, string | number | boolean | null>>;
}

export interface TraceSpanPhase {
  readonly name: string;
  readonly startTimeNs: string;
  readonly endTimeNs: string;
  readonly kind?: TracePhaseKind;
}

export interface TraceMarker {
  readonly timeNs: string;
  readonly label: string;
  readonly description?: string;
  readonly tone?: 'info' | 'warning' | 'danger';
}

export interface TraceSpan extends Entity {
  readonly startTimeNs: string;
  readonly endTimeNs: string;
  readonly service?: string;
  readonly kind?: TraceSpanKind;
  readonly status?: TraceStatus;
  readonly statusMessage?: string;
  readonly events?: readonly TraceSpanEvent[];
  readonly phases?: readonly TraceSpanPhase[];
}

export interface TraceOptions extends EntityOptions {
  /** `lanes` (default) packs parallel intervals; `waterfall` gives each span its own DFS row. */
  layout?: 'lanes' | 'waterfall';
  /** Defaults to true in `waterfall` and false in `lanes`. */
  showCriticalPath?: boolean;
  /** Highlights active uncovered self-time slices inside parent wait bars. Defaults to true in `waterfall`. */
  showSelfTime?: boolean;
  /** Color strategy across spans (`service` default, `status`, or `selfTime` hotspot scale). */
  colorBy?: 'service' | 'status' | 'selfTime';
  /** Zoomed overview minimap strip (`'auto'` default, `true` always, `false` hidden). */
  minimap?: 'auto' | boolean;
}

export interface TraceDocument extends EntityDocument {
  kind: 'trace';
  options?: TraceOptions;
  spans: TraceSpan[];
  markers?: readonly TraceMarker[];
  coverage?: 'complete' | 'partial' | 'unknown';
}

export interface TraceTiming {
  start: bigint;
  end: bigint;
  duration: bigint;
  coveredChildDuration: bigint;
  uncoveredDuration: bigint;
  /** Non-overlapping slices of `[start, end]` not covered by supplied direct children. */
  uncoveredIntervals: readonly { start: bigint; end: bigint }[];
}

export interface CompiledTrace {
  kind: 'trace';
  document: TraceDocument;
  hierarchy: Hierarchy<TraceSpan>;
  timings: ReadonlyMap<string, TraceTiming>;
  startTimeNs: bigint;
  endTimeNs: bigint;
  durationNs: bigint;
  issues: readonly HierarchyIssue[];
  criticalPath: ReadonlySet<string>;
}
export type TraceView = HierarchyView<TraceSpan>;

const SPAN_KINDS = ['internal', 'server', 'client', 'producer', 'consumer'] as const;
const PHASE_KINDS = [
  'queue',
  'connect',
  'tls',
  'send',
  'wait',
  'receive',
  'compute',
  'io'
] as const;

function status(value: unknown, path: string): TraceStatus {
  if (typeof value !== 'string' || !['unset', 'ok', 'error'].includes(value))
    fail(path, 'Expected unset, ok or error.');
  return value as TraceStatus;
}

function spanKind(value: unknown, path: string): TraceSpanKind {
  if (typeof value !== 'string' || !SPAN_KINDS.includes(value as TraceSpanKind))
    fail(path, `Expected ${SPAN_KINDS.join(', ')}.`);
  return value as TraceSpanKind;
}

function spanEvents(value: unknown, path: string): TraceSpanEvent[] {
  if (!Array.isArray(value) || value.length > ENTITY_LIMITS.events)
    fail(path, `Expected at most ${ENTITY_LIMITS.events} events.`);
  return value.map((value, i) => {
    const at = `${path}[${i}]`,
      input = object(value, at, ['timeNs', 'name', 'status', 'attributes']);
    return {
      timeNs: integer(input.timeNs, `${at}.timeNs`, true),
      name: text(input.name, `${at}.name`, true),
      ...(input.status !== undefined ? { status: status(input.status, `${at}.status`) } : {}),
      ...(input.attributes !== undefined
        ? { attributes: attributes(input.attributes, `${at}.attributes`) }
        : {})
    };
  });
}

function spanPhases(value: unknown, path: string): TraceSpanPhase[] {
  if (!Array.isArray(value) || value.length > 32) fail(path, 'Expected at most 32 span phases.');
  return value.map((entry, i) => {
    const at = `${path}[${i}]`,
      input = object(entry, at, ['name', 'startTimeNs', 'endTimeNs', 'kind']);
    const startTimeNs = integer(input.startTimeNs, `${at}.startTimeNs`, true),
      endTimeNs = integer(input.endTimeNs, `${at}.endTimeNs`, true);
    if (BigInt(endTimeNs) < BigInt(startTimeNs))
      fail(`${at}.endTimeNs`, 'Must be at or after startTimeNs.');
    let kind: TracePhaseKind | undefined;
    if (input.kind !== undefined) {
      if (typeof input.kind !== 'string' || !PHASE_KINDS.includes(input.kind as TracePhaseKind))
        fail(`${at}.kind`, `Expected ${PHASE_KINDS.join(', ')}.`);
      kind = input.kind as TracePhaseKind;
    }
    return {
      name: text(input.name, `${at}.name`, true),
      startTimeNs,
      endTimeNs,
      ...(kind ? { kind } : {})
    };
  });
}

function traceMarkers(value: unknown, path: string): TraceMarker[] {
  if (!Array.isArray(value) || value.length > 32) fail(path, 'Expected at most 32 markers.');
  return value.map((entry, i) => {
    const at = `${path}[${i}]`,
      input = object(entry, at, ['timeNs', 'label', 'description', 'tone']);
    let tone: TraceMarker['tone'];
    if (input.tone !== undefined) {
      if (typeof input.tone !== 'string' || !['info', 'warning', 'danger'].includes(input.tone))
        fail(`${at}.tone`, 'Expected info, warning or danger.');
      tone = input.tone as TraceMarker['tone'];
    }
    return {
      timeNs: integer(input.timeNs, `${at}.timeNs`, true),
      label: text(input.label, `${at}.label`, true),
      ...(input.description !== undefined
        ? { description: text(input.description, `${at}.description`) }
        : {}),
      ...(tone ? { tone } : {})
    };
  });
}

export function parseTraceDocument(value: unknown): TraceDocument {
  const input = object(value, 'document', [
    'version',
    'kind',
    'title',
    'description',
    'options',
    'spans',
    'markers',
    'coverage'
  ]);
  if (input.kind !== 'trace') fail('kind', 'Expected trace.');
  const spans = list(input.spans, 'spans').map((value, i) => {
    const path = `spans[${i}]`,
      input = object(value, path);
    const source: TraceSpan = {
      ...entity(value, path, [
        'startTimeNs',
        'endTimeNs',
        'service',
        'kind',
        'status',
        'statusMessage',
        'events',
        'phases'
      ]),
      startTimeNs: integer(input.startTimeNs, `${path}.startTimeNs`, true),
      endTimeNs: integer(input.endTimeNs, `${path}.endTimeNs`, true),
      ...(input.service !== undefined ? { service: text(input.service, `${path}.service`) } : {}),
      ...(input.kind !== undefined ? { kind: spanKind(input.kind, `${path}.kind`) } : {}),
      ...(input.statusMessage !== undefined
        ? { statusMessage: text(input.statusMessage, `${path}.statusMessage`) }
        : {})
    };
    if (BigInt(source.endTimeNs) < BigInt(source.startTimeNs))
      fail(`${path}.endTimeNs`, 'Must be at or after startTimeNs.');
    return {
      ...source,
      ...(input.status !== undefined ? { status: status(input.status, `${path}.status`) } : {}),
      ...(input.events !== undefined ? { events: spanEvents(input.events, `${path}.events`) } : {}),
      ...(input.phases !== undefined ? { phases: spanPhases(input.phases, `${path}.phases`) } : {})
    };
  });
  const result: TraceDocument = {
    ...documentHeader(input, {
      layout: ['lanes', 'waterfall'],
      showCriticalPath: [true, false],
      showSelfTime: [true, false],
      colorBy: ['service', 'status', 'selfTime'],
      minimap: ['auto', true, false]
    }),
    kind: 'trace',
    spans,
    ...(input.markers !== undefined ? { markers: traceMarkers(input.markers, 'markers') } : {})
  };
  if (input.coverage !== undefined) {
    if (
      typeof input.coverage !== 'string' ||
      !['complete', 'partial', 'unknown'].includes(input.coverage)
    )
      fail('coverage', 'Expected complete, partial or unknown.');
    result.coverage = input.coverage as TraceDocument['coverage'];
  }
  return result;
}

export function compileTrace(input: unknown): CompiledTrace {
  const document = parseTraceDocument(input);
  // Pre-parse BigInt bounds once per span so `hierarchy()` sorting performs zero string conversions.
  const bounds = new Map<string, { start: bigint; end: bigint }>();
  for (const source of document.spans) {
    bounds.set(source.id, { start: BigInt(source.startTimeNs), end: BigInt(source.endTimeNs) });
  }
  const tree = hierarchy(document.spans, 'spans', (a, b) => {
    const sa = bounds.get(a.id)!.start,
      sb = bounds.get(b.id)!.start;
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });
  const timings = new Map<string, TraceTiming>(),
    issues = [...tree.issues];
  let startTimeNs = 0n,
    endTimeNs = 0n;
  for (let index = 0; index < document.spans.length; index++) {
    const source = document.spans[index];
    const { start, end } = bounds.get(source.id)!;
    if (!index || start < startTimeNs) startTimeNs = start;
    if (!index || end > endTimeNs) endTimeNs = end;
    const children = tree.children.get(source.id);
    let coveredChildDuration = 0n;
    const uncoveredIntervals: { start: bigint; end: bigint }[] = [];
    if (children?.length) {
      const intervals: { start: bigint; end: bigint }[] = [];
      for (const child of children) {
        const { start: childStart, end: childEnd } = bounds.get(child.id)!;
        if (childStart < start || childEnd > end)
          issues.push({ kind: 'outside-parent', id: child.id, parentId: source.id });
        // biome-ignore lint/complexity/useMathMinMax: bigint operands are not supported by Math.max
        const clampedStart = childStart < start ? start : childStart;
        // biome-ignore lint/complexity/useMathMinMax: bigint operands are not supported by Math.min
        const clampedEnd = childEnd > end ? end : childEnd;
        if (clampedStart < clampedEnd) intervals.push({ start: clampedStart, end: clampedEnd });
      }
      intervals.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
      let cursor = start;
      for (const interval of intervals) {
        if (interval.start > cursor) {
          uncoveredIntervals.push({ start: cursor, end: interval.start });
          coveredChildDuration += interval.end - interval.start;
          cursor = interval.end;
        } else if (interval.end > cursor) {
          coveredChildDuration += interval.end - cursor;
          cursor = interval.end;
        }
      }
      if (cursor < end) uncoveredIntervals.push({ start: cursor, end });
    } else if (end > start) {
      uncoveredIntervals.push({ start, end });
    }
    timings.set(source.id, {
      start,
      end,
      duration: end - start,
      coveredChildDuration,
      uncoveredDuration: end - start - coveredChildDuration,
      uncoveredIntervals
    });
  }
  return {
    kind: 'trace',
    document,
    hierarchy: tree,
    timings,
    startTimeNs,
    endTimeNs,
    durationNs: endTimeNs - startTimeNs,
    issues,
    criticalPath: computeTraceCriticalPath(tree, timings)
  };
}

/**
 * Walk backward from the latest-ending root: the last-finishing child active before the
 * current point determines parent completion; gaps between chosen children are parent self time.
 */
export function computeTraceCriticalPath(
  tree: Hierarchy<TraceSpan>,
  timings: ReadonlyMap<string, TraceTiming>
): ReadonlySet<string> {
  const result = new Set<string>(),
    end = (source: TraceSpan) => timings.get(source.id)!.end;
  const root = tree.roots.reduce<TraceSpan | undefined>(
    (best, source) => (!best || end(source) > end(best) ? source : best),
    undefined
  );
  const stack = root ? [{ source: root, until: end(root) }] : [];
  while (stack.length) {
    const { source, until } = stack.pop()!;
    result.add(source.id);
    let point = until;
    const children = [...(tree.children.get(source.id) ?? [])].sort((a, b) =>
      end(a) > end(b) ? -1 : end(a) < end(b) ? 1 : 0
    );
    for (const child of children) {
      const timing = timings.get(child.id)!;
      if (timing.start >= point) continue;
      // biome-ignore lint/complexity/useMathMinMax: bigint operands are not supported by Math.min
      stack.push({ source: child, until: timing.end < point ? timing.end : point });
      point = timing.start;
    }
  }
  return result;
}

class Heap<T> {
  private values: T[] = [];
  constructor(private less: (a: T, b: T) => boolean) {}
  get first() {
    return this.values[0];
  }
  push(value: T) {
    let i = this.values.push(value) - 1;
    while (i) {
      const parent = (i - 1) >>> 1;
      if (!this.less(value, this.values[parent])) break;
      this.values[i] = this.values[parent];
      i = parent;
    }
    this.values[i] = value;
  }
  pop(): T | undefined {
    const first = this.values[0],
      value = this.values.pop();
    if (!this.values.length || value === undefined) return first;
    let i = 0;
    while (2 * i + 1 < this.values.length) {
      let child = 2 * i + 1;
      if (child + 1 < this.values.length && this.less(this.values[child + 1], this.values[child]))
        child++;
      if (!this.less(this.values[child], value)) break;
      this.values[i] = this.values[child];
      i = child;
    }
    this.values[i] = value;
    return first;
  }
}

function phaseFill(kind: TracePhaseKind | undefined, index: number): string {
  switch (kind) {
    case 'queue':
      return 'color-mix(in srgb, var(--color-chart-semantic-trace) 30%, var(--color-surface))';
    case 'connect':
      return 'color-mix(in srgb, var(--color-chart-series-4) 38%, var(--color-surface))';
    case 'tls':
      return 'color-mix(in srgb, var(--color-chart-series-3) 38%, var(--color-surface))';
    case 'send':
      return 'color-mix(in srgb, var(--color-chart-series-9) 38%, var(--color-surface))';
    case 'wait':
      return 'color-mix(in srgb, var(--color-chart-series-2) 34%, var(--color-surface))';
    case 'receive':
    case 'io':
      return 'color-mix(in srgb, var(--color-chart-series-1) 40%, var(--color-surface))';
    case 'compute':
      return 'color-mix(in srgb, var(--color-chart-series-5) 40%, var(--color-surface))';
    default:
      return `color-mix(in srgb, var(--color-chart-series-${(index % 10) + 1}) 36%, var(--color-surface))`;
  }
}

function traceSpanPaint(
  source: TraceSpan,
  timing: TraceTiming,
  maxSelfNs: bigint,
  colorBy: NonNullable<TraceOptions['colorBy']>,
  hasChildWait: boolean
): { fill: string; activeFill: string; stroke: string; swatch: string } {
  if (colorBy === 'selfTime') {
    const share =
      maxSelfNs > 0n ? Math.sqrt(Number(timing.uncoveredDuration) / Number(maxSelfNs)) : 0;
    const hue =
      share >= 0.66
        ? 'var(--color-chart-series-5)'
        : share >= 0.3
          ? 'var(--color-chart-semantic-warning)'
          : 'var(--color-chart-series-1)';
    const line =
      share >= 0.66
        ? 'var(--color-chart-series-5-line)'
        : share >= 0.3
          ? 'var(--color-chart-semantic-warning-line)'
          : 'var(--color-chart-series-1-line)';
    const mix = Math.round(14 + 26 * Math.min(1, share));
    return {
      fill: `color-mix(in srgb, ${hue} ${hasChildWait ? Math.max(11, mix - 10) : mix}%, var(--color-surface))`,
      activeFill: `color-mix(in srgb, ${hue} ${Math.min(44, mix + 10)}%, var(--color-surface))`,
      stroke:
        source.status === 'error'
          ? 'color-mix(in srgb, var(--color-chart-semantic-error-line) 78%, var(--color-surface))'
          : `color-mix(in srgb, ${line} 62%, var(--color-surface))`,
      swatch: line
    };
  }
  if (source.status === 'error') {
    return {
      fill: `color-mix(in srgb, var(--color-chart-semantic-error) ${hasChildWait ? 16 : 26}%, var(--color-surface))`,
      activeFill: 'color-mix(in srgb, var(--color-chart-semantic-error) 34%, var(--color-surface))',
      stroke:
        'color-mix(in srgb, var(--color-chart-semantic-error-line) 74%, var(--color-surface))',
      swatch: 'var(--color-chart-semantic-error-line)'
    };
  }
  if (colorBy === 'status') {
    if (source.status === 'ok') {
      return {
        fill: `color-mix(in srgb, var(--color-chart-semantic-success) ${hasChildWait ? 14 : 23}%, var(--color-surface))`,
        activeFill:
          'color-mix(in srgb, var(--color-chart-semantic-success) 32%, var(--color-surface))',
        stroke:
          'color-mix(in srgb, var(--color-chart-semantic-success-line) 62%, var(--color-surface))',
        swatch: 'var(--color-chart-semantic-success-line)'
      };
    }
    return {
      fill: `color-mix(in srgb, var(--color-chart-semantic-trace) ${hasChildWait ? 12 : 20}%, var(--color-surface))`,
      activeFill: 'color-mix(in srgb, var(--color-chart-semantic-trace) 28%, var(--color-surface))',
      stroke:
        'color-mix(in srgb, var(--color-chart-semantic-trace-line) 54%, var(--color-surface))',
      swatch: 'var(--color-chart-semantic-trace-line)'
    };
  }
  const painted = entityPaint(source.service ?? source.name, hasChildWait ? 15 : 24);
  return {
    fill: painted.fill,
    activeFill: painted.activeFill,
    stroke: painted.stroke,
    swatch: painted.swatch
  };
}

/** Pack parallel intervals in independent lanes within each depth; never add sibling durations. */
export function createTraceView(
  compiled: CompiledTrace,
  collapsed: ReadonlySet<string> = new Set(),
  highlighted?: ReadonlySet<string> | null
): TraceView {
  const sources = visibleSources(compiled.hierarchy, collapsed),
    levels = new Map<number, TraceSpan[]>(),
    rows = new Map<string, number>(),
    options = compiled.document.options,
    waterfall = options?.layout === 'waterfall',
    critical = options?.showCriticalPath ?? waterfall,
    showSelfTime = options?.showSelfTime ?? waterfall,
    colorBy = options?.colorBy ?? 'service',
    dim = !!highlighted?.size;

  if (waterfall) {
    for (let row = 0; row < sources.length; row++) rows.set(sources[row].id, row);
  } else {
    for (const source of sources) {
      const depth = compiled.hierarchy.depth.get(source.id)!;
      let values = levels.get(depth);
      if (!values) {
        values = [];
        levels.set(depth, values);
      }
      values.push(source);
    }
  }
  let rowCount = waterfall ? sources.length : 0;
  for (const [, values] of [...levels].sort(([a], [b]) => a - b)) {
    values.sort((a, b) => {
      const sa = compiled.timings.get(a.id)!.start,
        sb = compiled.timings.get(b.id)!.start;
      return sa < sb ? -1 : sa > sb ? 1 : 0;
    });
    const active = new Heap<{ end: bigint; lane: number }>(
        (a, b) => a.end < b.end || (a.end === b.end && a.lane < b.lane)
      ),
      free = new Heap<number>((a, b) => a < b);
    let count = 0;
    for (const source of values) {
      const timing = compiled.timings.get(source.id)!;
      while (active.first && active.first.end <= timing.start) free.push(active.pop()!.lane);
      const lane = free.pop() ?? count++;
      rows.set(source.id, rowCount + lane);
      active.push({ end: timing.end, lane });
    }
    rowCount += count;
  }

  let maxSelfNs = 0n;
  if (colorBy === 'selfTime') {
    for (const source of sources) {
      const selfNs = compiled.timings.get(source.id)!.uncoveredDuration;
      if (selfNs > maxSelfNs) maxSelfNs = selfNs;
    }
  }

  const issuesById = new Map<string, HierarchyIssue[]>();
  for (const issue of compiled.issues) {
    let values = issuesById.get(issue.id);
    if (!values) {
      values = [];
      issuesById.set(issue.id, values);
    }
    values.push(issue);
  }

  const locale = options?.locale;
  const at = (value: bigint) => ratio(value - compiled.startTimeNs, compiled.durationNs);

  const items: HierarchyItem<TraceSpan>[] = sources.map((source) => {
    const timing = compiled.timings.get(source.id)!,
      error = source.status === 'error',
      hasChildren = !!(
        compiled.hierarchy.children.get(source.id)?.length && !collapsed.has(source.id)
      ),
      hasChildWait =
        showSelfTime && hasChildren && timing.coveredChildDuration > 0n && !source.phases?.length,
      paint = traceSpanPaint(source, timing, maxSelfNs, colorBy, hasChildWait),
      onPath = critical && compiled.criticalPath.has(source.id),
      events = source.events ?? [],
      phases = source.phases ?? [];

    let subSegments: HierarchySubSegment[] | undefined;
    if (phases.length) {
      subSegments = phases.map((phase, idx) => ({
        start: at(BigInt(phase.startTimeNs)),
        end: at(BigInt(phase.endTimeNs)),
        fill: phaseFill(phase.kind, idx)
      }));
    } else if (hasChildWait && timing.uncoveredIntervals.length <= 12) {
      subSegments = timing.uncoveredIntervals.map((slice) => ({
        start: at(slice.start),
        end: at(slice.end),
        fill: paint.activeFill
      }));
    }

    let memoNote: string | undefined;
    const lazyNote = () => {
      memoNote ??= formatNanoseconds(timing.duration, 1n, locale);
      return memoNote;
    };

    const interaction = lazyInteraction(`trace:${source.id}`, [source], () => {
      const sourceIssues = issuesById.get(source.id) ?? [];
      const annotations: InspectionRow[] = [
        ...(onPath ? [{ label: 'Critical path', value: 'Yes' }] : []),
        ...(source.kind
          ? [{ label: 'Span kind', value: source.kind, format: 'code' as const }]
          : []),
        ...(source.status
          ? [
              {
                label: 'Status',
                value: source.status,
                ...(source.status === 'error' ? { tone: 'danger' as const } : {})
              }
            ]
          : []),
        ...(source.statusMessage
          ? [
              {
                label: 'Message',
                value: source.statusMessage,
                ...(source.status === 'error' ? { tone: 'danger' as const } : {})
              }
            ]
          : []),
        ...(sourceIssues.length
          ? [
              {
                label: 'Relationships',
                tone: 'warning' as const,
                value: sourceIssues
                  .map((issue) =>
                    issue.kind === 'missing-parent' ? 'Missing parent' : 'Outside parent interval'
                  )
                  .join('; ')
              }
            ]
          : []),
        ...(phases.length
          ? phases.map((phase) => ({
              label: `Phase · ${phase.name}`,
              value: formatNanoseconds(
                BigInt(phase.endTimeNs) - BigInt(phase.startTimeNs),
                1n,
                locale
              ),
              format: 'number' as const
            }))
          : []),
        ...(events.length
          ? [
              {
                label: 'Events',
                value: formatInteger(BigInt(events.length), locale),
                format: 'number' as const
              },
              ...events.map((event) => ({
                label: event.name,
                value: event.timeNs,
                format: 'code' as const,
                ...(event.status === 'error' ? { tone: 'danger' as const } : {})
              }))
            ]
          : [])
      ];

      return {
        title: source.name,
        context: source.service,
        color: paint.swatch,
        previewRows: [
          {
            label: 'Duration',
            value: lazyNote(),
            format: 'number'
          },
          ...annotations.filter(
            (row) =>
              row.label !== 'Span kind' &&
              !row.label.startsWith('Phase · ') &&
              (row.label !== 'Status' || row.value === 'error')
          )
        ],
        rows: [
          {
            label: 'Duration',
            format: 'number',
            value: `${formatNanoseconds(timing.duration, undefined, locale)} (${formatInteger(timing.duration, locale)} ns)`
          },
          {
            label: 'Uncovered time (supplied children)',
            format: 'number',
            value: `${formatInteger(timing.uncoveredDuration, locale)} ns`
          },
          { label: 'Start (ns)', value: source.startTimeNs, format: 'code' },
          { label: 'End (ns)', value: source.endTimeNs, format: 'code' },
          ...annotations
        ]
      };
    });

    return {
      id: source.id,
      title: source.name,
      start: at(timing.start),
      end: at(timing.end),
      row: rows.get(source.id)!,
      color: paint.fill,
      borderColor: paint.stroke,
      swatchColor: source.service || error ? paint.swatch : undefined,
      ...(error ? { error: true } : {}),
      ...(subSegments?.length ? { subSegments } : {}),
      ...(waterfall
        ? {
            depth: compiled.hierarchy.depth.get(source.id)!,
            label: source.service ? `${source.service} · ${source.name}` : source.name,
            parent: !!compiled.hierarchy.children.get(source.id)?.length,
            note: lazyNote
          }
        : {}),
      ...(onPath
        ? {
            accent: error ? 'var(--color-chart-semantic-error-line)' : 'var(--color-text-brand)'
          }
        : {}),
      ...(events.length
        ? {
            events: events.map((event) => ({
              at: at(BigInt(event.timeNs)),
              fill:
                event.status === 'error'
                  ? 'var(--color-chart-semantic-error-line)'
                  : 'var(--color-surface)',
              stroke:
                event.status === 'error' ? 'var(--color-surface)' : 'var(--color-text-primary)'
            }))
          }
        : {}),
      ...(dim && !highlighted!.has(source.id) ? { dimmed: true } : {}),
      interaction
    };
  });

  const markers: HierarchyMarker[] | undefined = compiled.document.markers?.map((m) => ({
    at: at(BigInt(m.timeNs)),
    timeNs: m.timeNs,
    label: m.label,
    description: m.description,
    color:
      m.tone === 'danger'
        ? 'var(--color-chart-semantic-error-line)'
        : m.tone === 'warning'
          ? 'var(--color-chart-semantic-warning-line)'
          : m.tone === 'info'
            ? 'var(--color-chart-semantic-info-line)'
            : 'var(--color-chart-annotation)'
  }));

  return createView({
    kind: 'trace',
    document: compiled.document,
    items,
    collapsed: new Set(collapsed),
    rowCount,
    issues: compiled.issues,
    domainSize: compiled.durationNs,
    formatValue: (value, resolution) => formatNanoseconds(value, resolution, locale),
    axisTitle: 'Elapsed time from earliest supplied span',
    minimapMode: options?.minimap ?? 'auto',
    ...(markers?.length ? { markers } : {}),
    ...(waterfall ? { tree: true } : {})
  });
}

export function layoutTrace(
  view: TraceView,
  width: number,
  height: number,
  measure: MeasureText,
  viewport?: ViewportState
): ChartScene<TraceSpan> {
  return layoutHierarchy(view, width, height, measure, viewport);
}
