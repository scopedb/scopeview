import { formatShareBigInt } from '../../data/compact-format.js';
import { extractPackageKey } from './layout.js';
import type { CompiledTrace } from '../trace.js';
import type { CompiledProfile } from '../profile.js';

export interface HierarchySearch {
  query: string;
  matchedIds: Set<string>;
  /** Matched node IDs in deterministic DFS pre-order for Next/Previous match navigation. */
  orderedIds: string[];
  matchedCount: number;
  totalCount: number;
  /** Trace: count of matched spans with `status === 'error'`. */
  errorMatchCount?: number;
  /** Profiles: inclusive weight of matched frames, never counting a nested match twice. */
  matchedWeight?: bigint;
  totalWeight?: bigint;
  matchedShare?: string;
}

interface IndexedNode {
  readonly id: string;
  readonly name: string;
  readonly secondary: string;
  readonly status: string;
  readonly kind: string;
  readonly haystack: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly isRoot: boolean;
  readonly isLeaf: boolean;
  readonly isCritical: boolean;
  readonly durationOrTotal: bigint;
  readonly selfValue: bigint;
  readonly sharePercent: number;
  readonly deltaValue: bigint;
  readonly deltaPercent: number;
}

const searchIndexCache = new WeakMap<CompiledTrace | CompiledProfile, readonly IndexedNode[]>();

function getSearchIndex(compiled: CompiledTrace | CompiledProfile): readonly IndexedNode[] {
  let cached = searchIndexCache.get(compiled);
  if (cached) return cached;
  const tree = compiled.hierarchy;
  const isTrace = compiled.kind === 'trace';
  const totalDomain = isTrace ? compiled.durationNs : compiled.totalWeight;

  cached = tree.order.map((source) => {
    const nameLower = source.name.toLowerCase();
    const rawSecondary =
      'service' in source && source.service
        ? source.service
        : 'file' in source && source.file
          ? source.file
          : extractPackageKey(source.name);
    const secondary = rawSecondary.toLowerCase();
    const status =
      'status' in source && typeof source.status === 'string' ? source.status.toLowerCase() : '';
    const kind =
      'kind' in source && typeof (source as { kind?: string }).kind === 'string'
        ? (source as { kind: string }).kind.toLowerCase()
        : '';
    const statusMsg =
      'statusMessage' in source &&
      typeof (source as { statusMessage?: string }).statusMessage === 'string'
        ? (source as { statusMessage: string }).statusMessage.toLowerCase()
        : '';
    const attrs: Record<string, string> = {};
    const parts: string[] = [nameLower, secondary];
    if (statusMsg) parts.push(statusMsg);
    if ('events' in source && Array.isArray(source.events)) {
      for (const ev of source.events) parts.push(ev.name.toLowerCase());
    }
    const phasesVal = (source as { readonly phases?: readonly { readonly name: string }[] }).phases;
    if (Array.isArray(phasesVal)) {
      for (const ph of phasesVal) parts.push(ph.name.toLowerCase());
    }
    if (source.attributes) {
      for (const [k, v] of Object.entries(source.attributes)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          const textVal = String(v).toLowerCase();
          attrs[k.toLowerCase()] = textVal;
          if (typeof v === 'string' || typeof v === 'number') parts.push(textVal);
        }
      }
    }
    let durationOrTotal = 0n,
      selfValue = 0n,
      deltaValue = 0n,
      deltaPercent = 0;
    if (isTrace) {
      const timing = compiled.timings.get(source.id)!;
      durationOrTotal = timing.duration;
      selfValue = timing.uncoveredDuration;
    } else {
      const weight = compiled.weights.get(source.id)!;
      durationOrTotal = weight.total;
      selfValue = weight.self;
      if (compiled.baselineTotalWeight !== undefined) {
        const base = weight.baselineTotal ?? 0n;
        deltaValue = weight.total - base;
        deltaPercent =
          base > 0n ? (Number(deltaValue) / Number(base)) * 100 : deltaValue > 0n ? 100 : 0;
      }
    }
    const sharePercent =
      totalDomain > 0n ? (Number(durationOrTotal) / Number(totalDomain)) * 100 : 0;
    return {
      id: source.id,
      name: nameLower,
      secondary,
      status,
      kind,
      haystack: parts.join('\0'),
      attrs,
      isRoot: !source.parentId || !tree.byId.has(source.parentId),
      isLeaf: !(tree.children.get(source.id)?.length ?? 0),
      isCritical: isTrace ? compiled.criticalPath.has(source.id) : false,
      durationOrTotal,
      selfValue,
      sharePercent,
      deltaValue,
      deltaPercent
    };
  });
  searchIndexCache.set(compiled, cached);
  return cached;
}

type Op = '>' | '>=' | '<' | '<=' | '=';

function parseComparison(raw: string): { op: Op; rest: string } {
  const m = /^(>=|<=|>|<|=)(.+)$/.exec(raw);
  return m ? { op: m[1] as Op, rest: m[2].trim() } : { op: '=', rest: raw.trim() };
}

function compareNum(actual: number, op: Op, target: number): boolean {
  if (op === '>') return actual > target;
  if (op === '>=') return actual >= target;
  if (op === '<') return actual < target;
  if (op === '<=') return actual <= target;
  return Math.abs(actual - target) < 1e-6;
}

function compareBig(actual: bigint, op: Op, target: bigint): boolean {
  if (op === '>') return actual > target;
  if (op === '>=') return actual >= target;
  if (op === '<') return actual < target;
  if (op === '<=') return actual <= target;
  return actual === target;
}

function parseDurationNsThreshold(raw: string): bigint | null {
  const m = /^(-?\d+(?:\.\d+)?)\s*(ns|us|µs|ms|s)?$/i.exec(raw);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  const unit = (m[2] ?? 'ns').toLowerCase();
  const mult =
    unit === 's'
      ? 1_000_000_000
      : unit === 'ms'
        ? 1_000_000
        : unit === 'us' || unit === 'µs'
          ? 1000
          : 1;
  return BigInt(Math.round(num * mult));
}

function buildQueryPredicate(
  rawQuery: string,
  isTrace: boolean
): ((node: IndexedNode) => boolean) | null {
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;
  const lowerFull = trimmed.toLowerCase();
  if (!trimmed.includes(':') && !trimmed.startsWith('-')) {
    return (node) => node.haystack.includes(lowerFull);
  }
  const tokens = trimmed.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [trimmed];
  const checks: ((node: IndexedNode) => boolean)[] = [];

  for (let token of tokens) {
    let negate = false;
    if (token.startsWith('-') && token.length > 1) {
      negate = true;
      token = token.slice(1);
    }
    const colon = token.indexOf(':');
    let fn: ((node: IndexedNode) => boolean) | null = null;
    if (colon > 0) {
      const key = token.slice(0, colon).toLowerCase();
      const val = token
        .slice(colon + 1)
        .replace(/^"|"$/g, '')
        .toLowerCase();
      if (val) {
        if (
          key === 'service' ||
          key === 'svc' ||
          key === 'file' ||
          key === 'pkg' ||
          key === 'package'
        ) {
          fn = (n) => n.secondary.includes(val);
        } else if (key === 'name' || key === 'fn' || key === 'span') {
          fn = (n) => n.name.includes(val);
        } else if (key === 'status') {
          fn = (n) => n.status === val;
        } else if (key === 'kind') {
          fn = (n) => n.kind === val;
        } else if (key === 'critical') {
          const want = val === 'true' || val === 'yes' || val === '1';
          fn = (n) => n.isCritical === want;
        } else if (key === 'is') {
          if (val === 'error') fn = (n) => n.status === 'error';
          else if (val === 'critical') fn = (n) => n.isCritical;
          else if (val === 'root') fn = (n) => n.isRoot;
          else if (val === 'leaf') fn = (n) => n.isLeaf;
        } else if (key === 'duration' || key === 'dur' || key === 'total') {
          const { op, rest } = parseComparison(val);
          const target = isTrace
            ? parseDurationNsThreshold(rest)
            : /^-?\d+$/.test(rest)
              ? BigInt(rest)
              : null;
          if (target !== null) fn = (n) => compareBig(n.durationOrTotal, op, target);
        } else if (key === 'self') {
          const { op, rest } = parseComparison(val);
          if (rest.endsWith('%')) {
            const pct = Number(rest.slice(0, -1));
            if (Number.isFinite(pct))
              fn = (n) =>
                compareNum(
                  n.durationOrTotal > 0n
                    ? (Number(n.selfValue) / Number(n.durationOrTotal)) * 100
                    : 0,
                  op,
                  pct
                );
          } else {
            const target = isTrace
              ? parseDurationNsThreshold(rest)
              : /^-?\d+$/.test(rest)
                ? BigInt(rest)
                : null;
            if (target !== null) fn = (n) => compareBig(n.selfValue, op, target);
          }
        } else if (key === 'share') {
          const { op, rest } = parseComparison(val.endsWith('%') ? val.slice(0, -1) : val);
          const pct = Number(rest);
          if (Number.isFinite(pct)) fn = (n) => compareNum(n.sharePercent, op, pct);
        } else if (key === 'delta') {
          const { op, rest } = parseComparison(val);
          if (rest.endsWith('%')) {
            const pct = Number(rest.slice(0, -1));
            if (Number.isFinite(pct)) fn = (n) => compareNum(n.deltaPercent, op, pct);
          } else if (/^[+-]?\d+$/.test(rest)) {
            const target = BigInt(rest);
            fn = (n) => compareBig(n.deltaValue, op, target);
          }
        } else if (key.startsWith('attr.')) {
          const attrKey = key.slice(5);
          fn = (n) => (n.attrs[attrKey] ?? '').includes(val);
        } else {
          const literal = token.replace(/^"|"$/g, '').toLowerCase();
          fn = (n) =>
            (key in n.attrs && n.attrs[key].includes(val)) || n.haystack.includes(literal);
        }
      }
    }
    if (!fn) {
      const literal = token.replace(/^"|"$/g, '').toLowerCase();
      fn = (n) => n.haystack.includes(literal);
    }
    checks.push(negate ? (n) => !fn!(n) : fn);
  }
  return (node) => {
    for (let i = 0; i < checks.length; i++) if (!checks[i](node)) return false;
    return true;
  };
}

/**
 * WeakMap-indexed case-insensitive & structured search across name, service, file, attributes,
 * status, critical path, duration/weight, share and differential deltas.
 */
export function searchHierarchy(
  compiled: CompiledTrace | CompiledProfile,
  query: string
): HierarchySearch {
  const tree = compiled.hierarchy;
  const matchedIds = new Set<string>();
  const orderedIds: string[] = [];
  let errorMatchCount = 0;
  const predicate = buildQueryPredicate(query, compiled.kind === 'trace');
  if (predicate) {
    const indexed = getSearchIndex(compiled);
    for (let i = 0; i < indexed.length; i++) {
      const node = indexed[i];
      if (predicate(node)) {
        matchedIds.add(node.id);
        orderedIds.push(node.id);
        if (node.status === 'error') errorMatchCount++;
      }
    }
  }
  const result: HierarchySearch = {
    query,
    matchedIds,
    orderedIds,
    matchedCount: matchedIds.size,
    totalCount: tree.sources.length,
    ...(compiled.kind === 'trace' ? { errorMatchCount } : {})
  };
  if (compiled.kind === 'profile') {
    const inside = new Set<string>();
    let matchedWeight = 0n;
    for (const source of compiled.hierarchy.order)
      if (source.parentId && inside.has(source.parentId)) inside.add(source.id);
      else if (matchedIds.has(source.id)) {
        inside.add(source.id);
        matchedWeight += compiled.weights.get(source.id)!.total;
      }
    result.matchedWeight = matchedWeight;
    result.totalWeight = compiled.totalWeight;
    result.matchedShare = formatShareBigInt(
      matchedWeight,
      compiled.totalWeight,
      undefined,
      compiled.document.options?.locale
    );
  }
  return result;
}
export const searchHierarchyView = searchHierarchy;
