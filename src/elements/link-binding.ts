import type {
  ChartLinkGroup,
  ChartLinkMember,
  ChartLinkUpdate,
  LinkedHighlight,
  LinkedSelection,
  LinkedTimeWindow
} from '../core/link-group.js';

export interface ChartLinkTarget extends EventTarget {
  linkedHighlight: LinkedHighlight | null;
  /** Optional current time domain in Unix milliseconds, used when `project` is omitted. */
  timeDomain?: { start: number; end: number } | null;
}
export interface ChartLinkBindingOptions<Detail> {
  id: string;
  /** When `project` is also omitted, defaults to the detail's `cursorTimeMs` in epoch ns. */
  cursor?(detail: Detail): string | null;
  selection?(detail: Detail): LinkedSelection | null;
  /** Map each peer update into this chart's family and current domain. When omitted, the peer
   * cursor is projected against `domain()` or the target's `timeDomain`. */
  project?(update: ChartLinkUpdate): LinkedHighlight | null;
  /** Current time domain in Unix milliseconds for automatic projection. */
  domain?(): { start: number; end: number } | null | undefined;
  /** The host may apply a linked window to its viewport or request new source data. */
  receive?(update: ChartLinkUpdate): void;
  viewportWindow?(detail: unknown): LinkedTimeWindow | null;
}

/** Project an epoch-nanosecond cursor into a [0, 1] fraction of a millisecond time domain. */
export function projectTimeCursorNs(
  cursorTimeNs: string | null,
  domain: { start: number; end: number } | null | undefined
): number | null {
  if (cursorTimeNs === null || !domain || !(domain.end > domain.start)) return null;
  let ns: bigint;
  try {
    ns = BigInt(cursorTimeNs);
  } catch {
    return null;
  }
  const ms = Number(ns / 1_000_000n) + Number(ns % 1_000_000n) / 1e6;
  const fraction = (ms - domain.start) / (domain.end - domain.start);
  return fraction >= 0 && fraction <= 1 ? fraction : null;
}

/** Thin browser binding. It owns listeners, never queries, source mapping or local pins. */
export function bindChartLinks<Detail>(
  target: ChartLinkTarget,
  group: ChartLinkGroup,
  options: ChartLinkBindingOptions<Detail>
): ChartLinkMember {
  const project =
    options.project ??
    (({ state }: ChartLinkUpdate): LinkedHighlight | null => {
      const cursor = projectTimeCursorNs(
        state.cursorTimeNs,
        options.domain ? options.domain() : target.timeDomain
      );
      return cursor === null ? null : { inspectionKey: null, cursor };
    });
  const cursor =
    options.cursor ??
    (!options.project &&
      ((detail: Detail) => {
        const time = (detail as { cursorTimeMs?: number | null } | null)?.cursorTimeMs;
        return Number.isFinite(time) ? String(BigInt(Math.round(time!)) * 1_000_000n) : null;
      }));
  let applying = false;
  const apply = (update: ChartLinkUpdate, receive = true) => {
    applying = true;
    try {
      target.linkedHighlight = project(update);
      if (receive) options.receive?.(update);
    } finally {
      applying = false;
    }
  };
  const member = group.connect(options.id, apply);
  const events = new AbortController();
  let connected = true;
  const signal = events.signal;
  target.addEventListener(
    'scope-ready',
    () => {
      // Geometry/domain may change after resize or data replacement. Reproject without
      // reapplying viewport commands, which would schedule another ready transaction.
      apply(
        {
          origin: null,
          changed: 'restore',
          state: group.state
        },
        false
      );
    },
    { signal }
  );
  target.addEventListener(
    'scope-inspect',
    (event) => {
      if (!applying && cursor) member.cursor(cursor((event as CustomEvent<Detail>).detail));
    },
    { signal }
  );
  target.addEventListener(
    'scope-select',
    (event) => {
      if (!applying && options.selection)
        member.select(options.selection((event as CustomEvent<Detail>).detail));
    },
    { signal }
  );
  target.addEventListener(
    'scope-viewport-change',
    (event) => {
      if (!applying && options.viewportWindow)
        member.window(options.viewportWindow((event as CustomEvent).detail));
    },
    { signal }
  );
  return {
    ...member,
    disconnect() {
      if (!connected) return;
      connected = false;
      events.abort();
      target.linkedHighlight = null;
      member.disconnect();
    }
  };
}
