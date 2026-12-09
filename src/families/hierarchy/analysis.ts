import { formatShareBigInt } from '../../data/compact-format.js';
import { SHARE_DECIMALS } from '../../data/number-format.js';
import { fail, object, text } from '../../data/validation.js';
import { extractPackageKey } from './layout.js';
import type { CompiledProfile, ProfileDocument, ProfileFrame, ProfileOptions } from '../profile.js';
import type { CompiledTrace } from '../trace.js';

export interface TraceServiceSummary {
  readonly service: string;
  readonly spanCount: number;
  readonly errorCount: number;
  readonly totalDurationNs: bigint;
  readonly selfDurationNs: bigint;
  readonly criticalPathDurationNs: bigint;
  readonly selfShare: string;
  readonly criticalShare: string;
}

export interface TraceSummary {
  readonly spanCount: number;
  readonly errorCount: number;
  readonly errorSpanIds: readonly string[];
  readonly durationNs: bigint;
  readonly totalSelfDurationNs: bigint;
  readonly criticalPathDurationNs: bigint;
  readonly maxConcurrency: number;
  readonly services: readonly TraceServiceSummary[];
}

/**
 * Compute exact BigInt service attribution, critical-path self-time share, error inventory,
 * and sweep-line peak concurrency for a compiled trace.
 */
export function summarizeTrace(compiled: CompiledTrace): TraceSummary {
  const locale = compiled.document.options?.locale;
  const errorSpanIds: string[] = [];
  const serviceMap = new Map<
    string,
    {
      spanCount: number;
      errorCount: number;
      totalNs: bigint;
      selfNs: bigint;
      criticalNs: bigint;
    }
  >();
  const events: { t: bigint; delta: number }[] = [];
  let totalSelfDurationNs = 0n;
  let criticalPathDurationNs = 0n;

  for (const span of compiled.document.spans) {
    const timing = compiled.timings.get(span.id)!;
    const isError = span.status === 'error';
    if (isError) errorSpanIds.push(span.id);
    const onCritical = compiled.criticalPath.has(span.id);
    const svc = span.service || '(unattributed)';
    let entry = serviceMap.get(svc);
    if (!entry) {
      entry = { spanCount: 0, errorCount: 0, totalNs: 0n, selfNs: 0n, criticalNs: 0n };
      serviceMap.set(svc, entry);
    }
    entry.spanCount++;
    if (isError) entry.errorCount++;
    entry.totalNs += timing.duration;
    entry.selfNs += timing.uncoveredDuration;
    totalSelfDurationNs += timing.uncoveredDuration;
    if (onCritical) {
      entry.criticalNs += timing.uncoveredDuration;
      criticalPathDurationNs += timing.uncoveredDuration;
    }
    if (timing.end > timing.start) {
      events.push({ t: timing.start, delta: 1 }, { t: timing.end, delta: -1 });
    }
  }

  events.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.delta - b.delta));
  let current = 0,
    maxConcurrency = 0;
  for (const ev of events) {
    current += ev.delta;
    if (current > maxConcurrency) maxConcurrency = current;
  }
  if (!maxConcurrency && compiled.document.spans.length) maxConcurrency = 1;

  const services: TraceServiceSummary[] = [...serviceMap.entries()]
    .sort(([, a], [, b]) =>
      b.selfNs > a.selfNs ? 1 : b.selfNs < a.selfNs ? -1 : b.spanCount - a.spanCount
    )
    .map(([service, item]) => ({
      service,
      spanCount: item.spanCount,
      errorCount: item.errorCount,
      totalDurationNs: item.totalNs,
      selfDurationNs: item.selfNs,
      criticalPathDurationNs: item.criticalNs,
      selfShare: formatShareBigInt(item.selfNs, totalSelfDurationNs, SHARE_DECIMALS, locale),
      criticalShare: formatShareBigInt(
        item.criticalNs,
        criticalPathDurationNs,
        SHARE_DECIMALS,
        locale
      )
    }));

  return {
    spanCount: compiled.document.spans.length,
    errorCount: errorSpanIds.length,
    errorSpanIds,
    durationNs: compiled.durationNs,
    totalSelfDurationNs,
    criticalPathDurationNs,
    maxConcurrency,
    services
  };
}

export interface ProfileHotspot {
  readonly name: string;
  readonly package: string;
  readonly occurrences: number;
  readonly selfWeight: bigint;
  readonly totalWeight: bigint;
  readonly selfShare: string;
  readonly totalShare: string;
  readonly baselineTotalWeight?: bigint;
  readonly deltaTotalWeight?: bigint;
}

export interface ProfilePackageSummary {
  readonly package: string;
  readonly frameCount: number;
  readonly selfWeight: bigint;
  readonly selfShare: string;
}

export interface ProfileSummary {
  readonly unit: string;
  readonly frameCount: number;
  readonly symbolCount: number;
  readonly totalWeight: bigint;
  readonly baselineTotalWeight?: bigint;
  readonly hotspotsBySelf: readonly ProfileHotspot[];
  readonly hotspotsByTotal: readonly ProfileHotspot[];
  readonly packages: readonly ProfilePackageSummary[];
  readonly topRegressions?: readonly ProfileHotspot[];
  readonly topImprovements?: readonly ProfileHotspot[];
}

/**
 * Aggregate Top-N Self/Total symbol hotspots, subsystem package shares, and (when differential)
 * top regressions and improvements across all call stacks.
 */
export function summarizeProfile(
  compiled: CompiledProfile,
  options: { limit?: number } = {}
): ProfileSummary {
  const limit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 20)));
  const locale = compiled.document.options?.locale;
  const diff = compiled.baselineTotalWeight !== undefined;

  const allHotspots: ProfileHotspot[] = [...compiled.symbols.values()].map((sym) => {
    const baseTotal = sym.baselineTotalWeight ?? 0n;
    return {
      name: sym.name,
      package: sym.package,
      occurrences: sym.occurrences,
      selfWeight: sym.selfWeight,
      totalWeight: sym.totalWeight,
      selfShare: formatShareBigInt(sym.selfWeight, compiled.totalWeight, SHARE_DECIMALS, locale),
      totalShare: formatShareBigInt(sym.totalWeight, compiled.totalWeight, SHARE_DECIMALS, locale),
      ...(diff
        ? {
            baselineTotalWeight: baseTotal,
            deltaTotalWeight: sym.totalWeight - baseTotal
          }
        : {})
    };
  });

  const hotspotsBySelf = [...allHotspots]
    .sort((a, b) =>
      b.selfWeight > a.selfWeight
        ? 1
        : b.selfWeight < a.selfWeight
          ? -1
          : b.totalWeight > a.totalWeight
            ? 1
            : -1
    )
    .slice(0, limit);

  const hotspotsByTotal = [...allHotspots]
    .sort((a, b) =>
      b.totalWeight > a.totalWeight
        ? 1
        : b.totalWeight < a.totalWeight
          ? -1
          : b.selfWeight > a.selfWeight
            ? 1
            : -1
    )
    .slice(0, limit);

  const pkgMap = new Map<string, { frameCount: number; selfWeight: bigint }>();
  for (const frame of compiled.document.frames) {
    const pkg = extractPackageKey(frame.name, frame.file);
    const weight = compiled.weights.get(frame.id)!;
    let entry = pkgMap.get(pkg);
    if (!entry) {
      entry = { frameCount: 0, selfWeight: 0n };
      pkgMap.set(pkg, entry);
    }
    entry.frameCount++;
    entry.selfWeight += weight.self;
  }
  const packages: ProfilePackageSummary[] = [...pkgMap.entries()]
    .sort(([, a], [, b]) =>
      b.selfWeight > a.selfWeight ? 1 : b.selfWeight < a.selfWeight ? -1 : 0
    )
    .slice(0, limit)
    .map(([pkg, item]) => ({
      package: pkg,
      frameCount: item.frameCount,
      selfWeight: item.selfWeight,
      selfShare: formatShareBigInt(item.selfWeight, compiled.totalWeight, SHARE_DECIMALS, locale)
    }));

  const topRegressions = diff
    ? [...allHotspots]
        .filter((h) => (h.deltaTotalWeight ?? 0n) > 0n)
        .sort((a, b) =>
          b.deltaTotalWeight! > a.deltaTotalWeight!
            ? 1
            : b.deltaTotalWeight! < a.deltaTotalWeight!
              ? -1
              : 0
        )
        .slice(0, limit)
    : undefined;

  const topImprovements = diff
    ? [...allHotspots]
        .filter((h) => (h.deltaTotalWeight ?? 0n) < 0n)
        .sort((a, b) =>
          a.deltaTotalWeight! < b.deltaTotalWeight!
            ? -1
            : a.deltaTotalWeight! > b.deltaTotalWeight!
              ? 1
              : 0
        )
        .slice(0, limit)
    : undefined;

  return {
    unit: compiled.document.unit,
    frameCount: compiled.document.frames.length,
    symbolCount: compiled.symbols.size,
    totalWeight: compiled.totalWeight,
    ...(diff ? { baselineTotalWeight: compiled.baselineTotalWeight } : {}),
    hotspotsBySelf,
    hotspotsByTotal,
    packages,
    ...(diff ? { topRegressions, topImprovements } : {})
  };
}

export interface FoldedProfileOptions {
  unit?: string;
  title?: string;
  description?: string;
  /** Optional baseline folded-stack text to construct a differential flame graph in one call. */
  baselineFolded?: string;
  options?: ProfileOptions;
}

interface TrieNode {
  id: string;
  name: string;
  parentId: string | null;
  self: bigint;
  baseSelf: bigint;
  children: Map<string, TrieNode>;
}

function ingestFolded(
  raw: string,
  roots: Map<string, TrieNode>,
  nodes: TrieNode[],
  isBaseline: boolean
) {
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(.+?)\s+(\d+)$/.exec(line);
    if (!match) fail(`folded[${i}]`, 'Expected "<frame1;frame2;...> <count>".');
    const stackPart = match[1].trim();
    const weight = BigInt(match[2]);
    const names = stackPart
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean);
    if (!names.length) continue;
    let map = roots;
    let parent: TrieNode | null = null;
    for (const frameName of names) {
      let node = map.get(frameName);
      if (!node) {
        node = {
          id: `f${nodes.length}`,
          name: frameName,
          parentId: parent ? parent.id : null,
          self: 0n,
          baseSelf: 0n,
          children: new Map()
        };
        nodes.push(node);
        map.set(frameName, node);
      }
      parent = node;
      map = node.children;
    }
    if (parent) {
      if (isBaseline) parent.baseSelf += weight;
      else parent.self += weight;
    }
  }
}

/**
 * Parse standard Brendan Gregg / `perf` / `pprof` / `async-profiler` folded stack lines
 * (`main;query;scan 420`) into a validated `ProfileDocument` (with optional `baselineFolded` diff).
 */
export function profileFromFolded(
  folded: string,
  inputOptions: FoldedProfileOptions = {}
): ProfileDocument {
  if (typeof folded !== 'string') fail('folded', 'Expected folded stack text.');
  object(inputOptions, 'options', ['unit', 'title', 'description', 'baselineFolded', 'options']);
  const unit =
    inputOptions.unit !== undefined ? text(inputOptions.unit, 'options.unit', true) : 'samples';
  const diff = inputOptions.baselineFolded !== undefined;
  if (diff && typeof inputOptions.baselineFolded !== 'string')
    fail('options.baselineFolded', 'Expected baseline folded stack text.');

  const roots = new Map<string, TrieNode>();
  const nodes: TrieNode[] = [];
  ingestFolded(folded, roots, nodes, false);
  if (diff) ingestFolded(inputOptions.baselineFolded!, roots, nodes, true);

  const frames: ProfileFrame[] = nodes.map((node) => ({
    id: node.id,
    name: node.name,
    ...(node.parentId ? { parentId: node.parentId } : {}),
    selfWeight: node.self.toString(),
    ...(diff ? { baselineSelfWeight: node.baseSelf.toString() } : {})
  }));

  return {
    version: 1,
    kind: 'profile',
    unit,
    ...(inputOptions.title !== undefined
      ? { title: text(inputOptions.title, 'options.title') }
      : {}),
    ...(inputOptions.description !== undefined
      ? { description: text(inputOptions.description, 'options.description') }
      : {}),
    ...(inputOptions.options !== undefined ? { options: inputOptions.options } : {}),
    frames
  };
}
