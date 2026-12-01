/** Host-only policy: deliberately separate from the user's field/chart configuration. */
export type ChartColorStrategy = 'auto' | 'consistent' | 'ranked' | 'semantic';

export type SemanticFamily = 'level' | 'status' | 'http';

/** Explicit standard field-name rules (Layer 1), including OpenTelemetry and HTTP conventions. */
export function semanticFamily(field: string | undefined): SemanticFamily | null {
  const key =
    field
      ?.trim()
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .toLowerCase()
      .replace(/^@/, '')
      .replace(/[./-]+/g, '_') ?? '';
  if (/(^|_)(status_code|http_code)$/.test(key)) return 'http';
  if (
    /(^|_)(level|loglevel|log_lvl|lvl|level_name|levelname|severity|severity_text|severity_name|sev)$/.test(
      key
    )
  ) {
    return 'level';
  }
  if (/(^|_)status$/.test(key)) return 'status';
  return null;
}

type SemanticRole =
  | 'info'
  | 'success'
  | 'warning'
  | 'error'
  | 'critical'
  | 'debug'
  | 'trace'
  | 'unknown';
type ConcreteSemanticRole = Exclude<SemanticRole, 'unknown'>;

const SEMANTIC_PREFIX_RE = /^(?:status_code|status|log_level|severity|level)_(.+)$/;
const OTEL_LEVEL_RE = /^(trace|debug|info|warn|error|fatal)[1-4]$/;
const NEUTRAL_STATUS_RE = /^(?:unset|cancell?ed)$/;

const LEVEL_MEANINGS: Record<string, ConcreteSemanticRole> = {
  trace: 'trace',
  verbose: 'trace',
  debug: 'debug',
  info: 'info',
  informational: 'info',
  information: 'info',
  notice: 'info',
  warn: 'warning',
  warning: 'warning',
  err: 'error',
  error: 'error',
  fatal: 'critical',
  critical: 'critical',
  crit: 'critical',
  alert: 'critical',
  emerg: 'critical',
  emergency: 'critical',
  panic: 'critical'
};

const STATUS_ONLY_MEANINGS: Record<string, ConcreteSemanticRole> = {
  running: 'info',
  active: 'info',
  started: 'info',
  in_progress: 'info',
  ok: 'success',
  success: 'success',
  successful: 'success',
  succeeded: 'success',
  pass: 'success',
  passed: 'success',
  healthy: 'success',
  complete: 'success',
  completed: 'success',
  pending: 'warning',
  degraded: 'warning',
  retrying: 'warning',
  throttled: 'warning',
  fail: 'error',
  failed: 'error',
  failure: 'error',
  unhealthy: 'error',
  timeout: 'error',
  timed_out: 'error',
  deadline_exceeded: 'error',
  unavailable: 'error',
  crashed: 'error',
  rejected: 'error',
  aborted: 'error'
};

function normalizeSemanticValue(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function unwrapSemanticToken(normalized: string): string {
  const prefixed = SEMANTIC_PREFIX_RE.exec(normalized);
  return prefixed ? prefixed[1] : normalized;
}

function levelRole(token: string): ConcreteSemanticRole | null {
  const base = token.replace(OTEL_LEVEL_RE, '$1');
  return Object.hasOwn(LEVEL_MEANINGS, base) ? LEVEL_MEANINGS[base] : null;
}

function statusWordRole(token: string): ConcreteSemanticRole | null {
  if (Object.hasOwn(STATUS_ONLY_MEANINGS, token)) return STATUS_ONLY_MEANINGS[token];
  if (Object.hasOwn(LEVEL_MEANINGS, token)) {
    const role = LEVEL_MEANINGS[token];
    return role === 'debug' || role === 'trace' ? null : role;
  }
  return null;
}

function httpCodeRole(normalized: string): ConcreteSemanticRole | null {
  if (/^[1-5](?:\d\d|xx)$/.test(normalized)) {
    const first = normalized[0];
    return first === '1' || first === '3'
      ? 'info'
      : first === '2'
        ? 'success'
        : first === '4'
          ? 'warning'
          : 'error';
  }
  return null;
}

/** Standard HTTP status codes used for value-only consensus; omits round 100/300 bucket steps. */
function isConsensusHttpToken(normalized: string): boolean {
  if (/^[1-5]xx$/.test(normalized)) return true;
  if (!/^[1-5]\d\d$/.test(normalized)) return false;
  const c = Number(normalized);
  return (
    (c >= 101 && c <= 103) ||
    (c >= 200 && c <= 208) ||
    c === 226 ||
    (c >= 301 && c <= 304) ||
    c === 307 ||
    c === 308 ||
    (c >= 400 && c <= 418) ||
    (c >= 421 && c <= 426) ||
    c === 428 ||
    c === 429 ||
    c === 431 ||
    c === 451 ||
    c === 499 ||
    (c >= 500 && c <= 508) ||
    c === 510 ||
    c === 511
  );
}

function matchesExplicitFamily(normalized: string, family: SemanticFamily): boolean {
  const unwrapped = unwrapSemanticToken(normalized);
  if (family === 'level') return (levelRole(unwrapped) ?? statusWordRole(unwrapped)) !== null;
  return (
    statusWordRole(unwrapped) !== null ||
    NEUTRAL_STATUS_RE.test(unwrapped) ||
    httpCodeRole(normalized) !== null
  );
}

/**
 * Resolve automatic semantic family for a category field and its observed values.
 * Layer 1: recognized semantic field names stay semantic unless all non-empty values are non-semantic.
 * Layer 2: arbitrary field names infer a semantic family when >= 2 distinct non-empty values reach
 * >= 75% agreement within a single semantic domain (with at least 1 concrete non-neutral match).
 */
export function resolveAutoSemanticFamily(
  field: string | undefined,
  values?: Iterable<string | null>
): SemanticFamily | null {
  if (!field) return null;
  const fieldFamily = semanticFamily(field);
  if (!values) return fieldFamily;

  if (fieldFamily) {
    let hasNonEmpty = false;
    for (const raw of values) {
      if (raw === null) continue;
      const normalized = normalizeSemanticValue(raw);
      if (!normalized) continue;
      hasNonEmpty = true;
      if (matchesExplicitFamily(normalized, fieldFamily)) return fieldFamily;
    }
    return hasNonEmpty ? null : fieldFamily;
  }

  const distinct = new Set<string>();
  for (const raw of values) {
    if (raw === null) continue;
    const normalized = normalizeSemanticValue(raw);
    if (normalized) distinct.add(normalized);
  }
  if (distinct.size < 2) return null;

  let levelHits = 0;
  let httpHits = 0;
  let statusHits = 0;
  let statusConcrete = 0;

  for (const normalized of distinct) {
    const unwrapped = unwrapSemanticToken(normalized);
    if (levelRole(unwrapped)) levelHits += 1;
    const isHttp = isConsensusHttpToken(normalized);
    if (isHttp) httpHits += 1;
    if (statusWordRole(unwrapped) || isHttp) {
      statusHits += 1;
      statusConcrete += 1;
    } else if (NEUTRAL_STATUS_RE.test(unwrapped)) {
      statusHits += 1;
    }
  }

  const total = distinct.size;
  const threshold = total * 3;
  let best: SemanticFamily | null = null;
  let bestHits = 0;
  if (levelHits > 0 && levelHits * 4 >= threshold && levelHits > bestHits) {
    best = 'level';
    bestHits = levelHits;
  }
  if (httpHits > 0 && httpHits * 4 >= threshold && httpHits > bestHits) {
    best = 'http';
    bestHits = httpHits;
  }
  if (statusConcrete > 0 && statusHits * 4 >= threshold && statusHits > bestHits) {
    best = 'status';
  }
  return best;
}

export function semanticPaint(value: string, family: SemanticFamily | null) {
  const normalized = normalizeSemanticValue(value);
  const unwrapped = unwrapSemanticToken(normalized);
  let role: SemanticRole = levelRole(unwrapped) ?? statusWordRole(unwrapped) ?? 'unknown';
  // Generic status fields often contain HTTP codes or 2xx–5xx classes. Bare levels
  // (for example 1–5) have no universal severity convention and must remain neutral.
  if (family !== 'level') {
    const httpRole = httpCodeRole(normalized);
    if (httpRole) role = httpRole;
  }
  return {
    color: `var(--color-chart-semantic-${role})`,
    lineColor: `var(--color-chart-semantic-${role}-line)`,
    lineType: role === 'trace' ? ('dashed' as const) : ('solid' as const)
  };
}

export function effectiveColorStrategy(
  strategy: ChartColorStrategy,
  field: string | undefined,
  singleMetric: boolean,
  values?: Iterable<string | null>
): Exclude<ChartColorStrategy, 'auto'> | 'theme' {
  if (strategy === 'semantic') return field ? 'semantic' : singleMetric ? 'theme' : 'consistent';
  if (strategy !== 'auto') return strategy;
  if (resolveAutoSemanticFamily(field, values)) return 'semantic';
  return !field && singleMetric ? 'theme' : 'consistent';
}
