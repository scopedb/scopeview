/** Host-only policy: deliberately separate from the user's field/chart configuration. */
export type ChartColorStrategy = 'auto' | 'consistent' | 'ranked' | 'semantic';

export type SemanticFamily = 'level' | 'status' | 'http' | 'grpc';

/** Explicit standard field-name rules (Layer 1), including OpenTelemetry, HTTP, and gRPC conventions. */
export function semanticFamily(field: string | undefined): SemanticFamily | null {
  const key =
    field
      ?.trim()
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .toLowerCase()
      .replace(/^@/, '')
      .replace(/[./-]+/g, '_') ?? '';
  if (/(^|_)grpc_(status_code|status|code)$/.test(key)) return 'grpc';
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

function indexRoles(
  groups: Partial<Record<ConcreteSemanticRole, string>>
): Record<string, ConcreteSemanticRole | undefined> {
  const map: Record<string, ConcreteSemanticRole | undefined> = Object.create(null);
  for (const [role, words] of Object.entries(groups)) {
    for (const word of words.split(' ')) map[word] = role as ConcreteSemanticRole;
  }
  return map;
}

const LEVEL_MEANINGS = /* @__PURE__ */ indexRoles({
  trace: 'trace verbose',
  debug: 'debug',
  info: 'info informational information notice',
  warning: 'warn warning',
  error: 'err error',
  critical: 'fatal critical crit alert emerg emergency panic'
});

const STATUS_ONLY_MEANINGS = /* @__PURE__ */ indexRoles({
  info: 'running active started in_progress',
  success: 'ok success successful succeeded pass passed healthy complete completed',
  warning: 'pending degraded retrying throttled',
  error:
    'fail failed failure unhealthy timeout timed_out deadline_exceeded unavailable crashed rejected aborted'
});

/** Canonical gRPC numeric codes 0..16 mapped to severity initials. */
const GRPC_CODES = 'suewewwwwweweeeew';
const GRPC_CODE_ROLE: Record<string, SemanticRole> = {
  s: 'success',
  u: 'unknown',
  w: 'warning',
  e: 'error'
};

const GRPC_NAME_ROLES = /* @__PURE__ */ indexRoles({
  warning:
    'invalid_argument not_found already_exists permission_denied resource_exhausted failed_precondition out_of_range unauthenticated',
  error: 'unknown unimplemented internal data_loss'
});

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
  return LEVEL_MEANINGS[token.replace(OTEL_LEVEL_RE, '$1')] ?? null;
}

function statusWordRole(token: string): ConcreteSemanticRole | null {
  const role = STATUS_ONLY_MEANINGS[token] ?? LEVEL_MEANINGS[token];
  return !role || role === 'debug' || role === 'trace' ? null : role;
}

function httpCodeRole(normalized: string): ConcreteSemanticRole | null {
  if (!/^[1-5](?:\d\d|xx)$/.test(normalized)) return null;
  const first = normalized[0];
  return first === '1' || first === '3'
    ? 'info'
    : first === '2'
      ? 'success'
      : first === '4'
        ? 'warning'
        : 'error';
}

function grpcCodeRole(normalized: string): SemanticRole | null {
  if (/^(?:1[0-6]|[0-9])$/.test(normalized)) return GRPC_CODE_ROLE[GRPC_CODES[Number(normalized)]];
  return GRPC_NAME_ROLES[unwrapSemanticToken(normalized)] ?? null;
}

/** Standard HTTP status codes used for value-only consensus. */
function isConsensusHttpToken(normalized: string): boolean {
  if (/^[1-5]xx$/.test(normalized)) return true;
  if (!/^[1-5]\d\d$/.test(normalized)) return false;
  const c = Number(normalized);
  return (
    (c >= 100 && c <= 103) ||
    (c >= 200 && c <= 208) ||
    c === 226 ||
    (c >= 300 && c <= 304) ||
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

/** Distinguishes specific HTTP status tokens (e.g. 404, 2xx) from round numeric buckets (200/300/400/500). */
function isSpecificHttpToken(normalized: string): boolean {
  return (
    /^[1-5]xx$/.test(normalized) ||
    (isConsensusHttpToken(normalized) && Number(normalized) % 100 !== 0)
  );
}

function semanticRoleFor(normalized: string, family: SemanticFamily | null): SemanticRole {
  const unwrapped = unwrapSemanticToken(normalized);
  let role: SemanticRole = levelRole(unwrapped) ?? statusWordRole(unwrapped) ?? 'unknown';
  if (family === 'grpc') {
    role = grpcCodeRole(normalized) ?? role;
  } else if (family !== 'level') {
    role = httpCodeRole(normalized) ?? role;
  }
  return role;
}

function matchesExplicitFamily(normalized: string, family: SemanticFamily): boolean {
  if (semanticRoleFor(normalized, family) !== 'unknown') return true;
  if (family === 'grpc' && grpcCodeRole(normalized) !== null) return true;
  return family !== 'level' && NEUTRAL_STATUS_RE.test(unwrapSemanticToken(normalized));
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
  let hasSpecificHttp = false;
  let hasStatusWord = false;
  for (const raw of values) {
    if (raw === null) continue;
    const normalized = normalizeSemanticValue(raw);
    if (!normalized) continue;
    distinct.add(normalized);
    if (!hasSpecificHttp && isSpecificHttpToken(normalized)) hasSpecificHttp = true;
    if (!hasStatusWord && statusWordRole(unwrapSemanticToken(normalized))) hasStatusWord = true;
  }
  if (distinct.size < 2) return null;

  let levelHits = 0;
  let httpHits = 0;
  let statusHits = 0;
  let statusConcrete = 0;

  for (const normalized of distinct) {
    const unwrapped = unwrapSemanticToken(normalized);
    if (levelRole(unwrapped)) levelHits += 1;
    const consensusHttp = isConsensusHttpToken(normalized);
    const isHttp = hasSpecificHttp && consensusHttp;
    if (isHttp) httpHits += 1;
    if (statusWordRole(unwrapped) || ((hasSpecificHttp || hasStatusWord) && consensusHttp)) {
      statusHits += 1;
      statusConcrete += 1;
    } else if (NEUTRAL_STATUS_RE.test(unwrapped)) {
      statusHits += 1;
    }
  }

  const threshold = distinct.size * 3;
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
  const role = semanticRoleFor(normalizeSemanticValue(value), family);
  return {
    color: `var(--color-chart-semantic-${role})`,
    lineColor: `var(--color-chart-semantic-${role}-line)`,
    lineType: role === 'trace' ? ('dashed' as const) : ('solid' as const)
  };
}

const ROLE_RANK: Record<SemanticRole, number> = {
  trace: 0,
  debug: 1000,
  success: 2000,
  info: 2500,
  warning: 4000,
  error: 5000,
  critical: 6000,
  unknown: 7000
};

/** Calm-to-severe sort rank for semantic series (bottom-to-top in stacked charts). */
export function semanticSortRank(value: string | null, family: SemanticFamily | null): number {
  if (value === null) return 8000;
  const n = normalizeSemanticValue(value);
  if (!n) return 7500;
  if (family === 'grpc' && /^(?:1[0-6]|[0-9])$/.test(n)) {
    const c = +n;
    return ROLE_RANK[GRPC_CODE_ROLE[GRPC_CODES[c]]] + c;
  }
  if (family !== 'level' && family !== 'grpc' && /^[1-5](?:\d\d|xx)$/.test(n)) {
    return (n[0] === '1' ? 1500 : +n[0] * 1000) + (n[1] === 'x' ? 99 : +n.slice(1));
  }
  const u = unwrapSemanticToken(n);
  return ROLE_RANK[semanticRoleFor(n, family)] + (OTEL_LEVEL_RE.test(u) ? +u[u.length - 1] : 0);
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
