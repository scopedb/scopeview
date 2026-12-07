import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const MODES = /** @type {const} */ (['light', 'dark']);
const TOKEN_REF = /\{([\w.-]+)\}/g;

const SERIES_SLOTS = [
  ['series-1', 'blue'],
  ['series-2', 'teal'],
  ['series-3', 'violet'],
  ['series-4', 'amber'],
  ['series-5', 'steel'],
  ['series-6', 'rose'],
  ['series-7', 'olive'],
  ['series-8', 'cyan'],
  ['series-9', 'clay'],
  ['series-10', 'indigo']
];

const SEMANTIC_ROLES = [
  'info',
  'success',
  'warning',
  'error',
  'critical',
  'debug',
  'trace',
  'unknown'
];

function collectTokens(document) {
  const map = new Map();
  function walk(group, path) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) return;
    if ('value' in group) {
      map.set(path, group);
      return;
    }
    for (const [key, child] of Object.entries(group)) walk(child, `${path}.${key}`);
  }
  for (const layer of ['foundation', 'semantic', 'component']) walk(document[layer], layer);
  return map;
}

/**
 * Parse a color expression (hex, rgb/rgba, or sRGB color-mix) into an sRGB [r, g, b]
 * triple in 0..255, alpha-composited onto `backdrop` when translucent.
 */
export function parseColorExpression(expr, backdrop, resolveToken) {
  const trimmed = expr.trim();
  if (/^#[\da-f]{6}$/i.test(trimmed)) {
    return [
      Number.parseInt(trimmed.slice(1, 3), 16),
      Number.parseInt(trimmed.slice(3, 5), 16),
      Number.parseInt(trimmed.slice(5, 7), 16)
    ];
  }
  if (/^#[\da-f]{3}$/i.test(trimmed)) {
    return [
      Number.parseInt(trimmed[1] + trimmed[1], 16),
      Number.parseInt(trimmed[2] + trimmed[2], 16),
      Number.parseInt(trimmed[3] + trimmed[3], 16)
    ];
  }
  const rgbMatch =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(trimmed);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    const a = rgbMatch[4] === undefined ? 1 : Number(rgbMatch[4]);
    return [
      r * a + backdrop[0] * (1 - a),
      g * a + backdrop[1] * (1 - a),
      b * a + backdrop[2] * (1 - a)
    ];
  }
  const mixMatch = /^color-mix\(\s*in srgb\s*,\s*(.+?)\s+([\d.]+)%\s*,\s*(.+?)\s*\)$/.exec(trimmed);
  if (mixMatch) {
    const ratio = Number(mixMatch[2]) / 100;
    const fg = parseColorExpression(mixMatch[1], backdrop, resolveToken);
    const bgExpr = mixMatch[3].trim();
    const bg =
      bgExpr === 'transparent' ? backdrop : parseColorExpression(bgExpr, backdrop, resolveToken);
    return [
      fg[0] * ratio + bg[0] * (1 - ratio),
      fg[1] * ratio + bg[1] * (1 - ratio),
      fg[2] * ratio + bg[2] * (1 - ratio)
    ];
  }
  const refMatch = /^\{([\w.-]+)\}$/.exec(trimmed);
  if (refMatch) return resolveToken(refMatch[1], backdrop);
  throw new Error(`Unsupported color expression in contrast audit: ${expr}`);
}

export function relativeLuminance([r, g, b]) {
  const [R, G, B] = [r, g, b].map((channel) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

export function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function rgbToLab([r, g, b]) {
  const [R, G, B] = [r, g, b].map((channel) => {
    const s = channel / 255;
    return s > 0.04045 ? ((s + 0.055) / 1.055) ** 2.4 : s / 12.92;
  });
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function cie76DeltaE(a, b) {
  const [l1, a1, b1] = rgbToLab(a);
  const [l2, a2, b2] = rgbToLab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

export function rgbToHex([r, g, b]) {
  return (
    '#' +
    [r, g, b]
      .map((channel) =>
        Math.max(0, Math.min(255, Math.round(channel)))
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  );
}

function createResolver(tokens, mode) {
  function resolveRaw(path, stack = []) {
    const token = tokens.get(path);
    if (!token) throw new Error(`Unknown token path: ${path}`);
    if (stack.includes(path)) throw new Error(`Token cycle: ${[...stack, path].join(' -> ')}`);
    const { value } = token;
    if (typeof value === 'object' && value !== null) {
      if (typeof value[mode] !== 'string')
        throw new Error(`Missing ${mode} color value on ${path}`);
      return value[mode];
    }
    if (typeof value !== 'string') throw new Error(`Expected color string on ${path}`);
    const alias = /^\{([\w.-]+)\}$/.exec(value)?.[1];
    if (alias) return resolveRaw(alias, [...stack, path]);
    return value.replace(TOKEN_REF, (_, target) => resolveRaw(target, [...stack, path]));
  }
  const baseBackdrop = mode === 'light' ? [255, 255, 255] : [0, 0, 0];
  return function resolveColor(path, backdrop = baseBackdrop) {
    const expr = resolveRaw(path);
    return parseColorExpression(expr, backdrop, (target, bg) => resolveColor(target, bg));
  };
}

/**
 * Audit every foreground/background contrast pair and palette separation invariant
 * across both light and dark themes from `src/theme/design-tokens.json`.
 */
export function auditDesignTokenContrast(document) {
  const tokens = collectTokens(document);
  const pairs = [];
  const invariants = [];

  const textSurfaces = [
    ['surface', 'semantic.surface.base'],
    ['reading', 'component.inspection.reading'],
    ['hover', 'semantic.surface.hover'],
    ['pressed', 'semantic.surface.pressed'],
    ['selected', 'semantic.surface.selected'],
    ['selectedHover', 'semantic.surface.selectedHover']
  ];

  const primaryTextTokens = [
    ['text.primary', 'semantic.text.primary'],
    ['text.secondary', 'semantic.text.secondary'],
    ['text.tertiary', 'semantic.text.tertiary'],
    ['text.brand', 'semantic.text.brand'],
    ['text.danger', 'semantic.text.danger']
  ];

  const chartTextPairs = [
    ['chart.warning', 'component.inspection.warning', 'surface', 'semantic.surface.base'],
    ['chart.warning', 'component.inspection.warning', 'reading', 'component.inspection.reading'],
    ['axis.label', 'component.axis.label', 'surface', 'semantic.surface.base'],
    ['annotation', 'component.annotation.color', 'surface', 'semantic.surface.base'],
    ['inspection.accent', 'component.inspection.accent', 'surface', 'semantic.surface.base']
  ];

  for (const mode of MODES) {
    const resolveColor = createResolver(tokens, mode);
    const surfaceBase = resolveColor('semantic.surface.base');
    const resolvedSurfaces = new Map();
    for (const [label, path] of textSurfaces) {
      resolvedSurfaces.set(
        label,
        path === 'semantic.surface.base' ? surfaceBase : resolveColor(path, surfaceBase)
      );
    }

    function record(group, fgLabel, fgPath, bgLabel, bgPath, minRatio) {
      const bg = resolvedSurfaces.get(bgLabel) ?? resolveColor(bgPath, surfaceBase);
      const fg = resolveColor(fgPath, bg);
      const ratio = contrastRatio(fg, bg);
      pairs.push({
        mode,
        group,
        fgLabel,
        fgPath,
        fgHex: rgbToHex(fg),
        bgLabel,
        bgPath,
        bgHex: rgbToHex(bg),
        ratio,
        minRatio,
        pass: ratio >= minRatio
      });
      return { fg, bg, ratio };
    }

    // 1. Text roles on all interactive & reading surfaces (WCAG 2.1 AA normal text >= 4.5:1)
    for (const [fgLabel, fgPath] of primaryTextTokens) {
      for (const [bgLabel, bgPath] of textSurfaces) {
        record('Text on surfaces', fgLabel, fgPath, bgLabel, bgPath, 4.5);
      }
    }
    for (const [fgLabel, fgPath, bgLabel, bgPath] of chartTextPairs) {
      record('Chart labels & chrome', fgLabel, fgPath, bgLabel, bgPath, 4.5);
    }

    // 2. KPI Outcome roles on base surface (WCAG 2.1 AA text >= 4.5:1)
    for (const role of ['good', 'bad', 'neutral']) {
      record(
        'Outcome text',
        `outcome.${role}`,
        `semantic.outcome.${role}`,
        'surface',
        'semantic.surface.base',
        4.5
      );
    }

    // 3. Semantic status fill (>= 3.0:1 non-text) and -line (>= 4.5:1 stroke/text)
    const semanticMetrics = {};
    for (const role of SEMANTIC_ROLES) {
      const fill = record(
        'Semantic fills',
        `semantic-${role}`,
        `semantic.status.${role}.fill`,
        'surface',
        'semantic.surface.base',
        3.0
      );
      const line = record(
        'Semantic lines',
        `semantic-${role}-line`,
        `semantic.status.${role}.line`,
        'surface',
        'semantic.surface.base',
        4.5
      );
      semanticMetrics[role] = { fill, line };
    }

    // 4. Categorical series 1..10 fill (>= 3.0:1 non-text) and -line (>= 4.5:1 stroke)
    const seriesMetrics = {};
    for (const [slot, name] of SERIES_SLOTS) {
      const fill = record(
        'Series fills',
        `${slot} (${name})`,
        `semantic.series.${name}.fill`,
        'surface',
        'semantic.surface.base',
        3.0
      );
      const line = record(
        'Series lines',
        `${slot}-line (${name})`,
        `semantic.series.${name}.line`,
        'surface',
        'semantic.surface.base',
        4.5
      );
      seriesMetrics[name] = { fill, line };
    }

    // 5. Severity salience ordering: critical >= error in both light and dark
    invariants.push({
      mode,
      name: 'critical-fill >= error-fill contrast',
      observed: `${semanticMetrics.critical.fill.ratio.toFixed(2)}:1 vs ${semanticMetrics.error.fill.ratio.toFixed(2)}:1`,
      threshold: 'critical >= error',
      pass: semanticMetrics.critical.fill.ratio >= semanticMetrics.error.fill.ratio
    });
    invariants.push({
      mode,
      name: 'critical-line >= error-line contrast',
      observed: `${semanticMetrics.critical.line.ratio.toFixed(2)}:1 vs ${semanticMetrics.error.line.ratio.toFixed(2)}:1`,
      threshold: 'critical >= error',
      pass: semanticMetrics.critical.line.ratio >= semanticMetrics.error.line.ratio
    });

    // 6. semantic-info cyan hue separation from series-1 (blue) and series-2 (teal)
    for (const [targetName, targetLabel] of [
      ['blue', 'series-1'],
      ['teal', 'series-2']
    ]) {
      const fillDe = cie76DeltaE(semanticMetrics.info.fill.fg, seriesMetrics[targetName].fill.fg);
      const lineDe = cie76DeltaE(semanticMetrics.info.line.fg, seriesMetrics[targetName].line.fg);
      invariants.push({
        mode,
        name: `semantic-info vs ${targetLabel} fill ΔE`,
        observed: fillDe.toFixed(1),
        threshold: '>= 25.0',
        pass: fillDe >= 25
      });
      invariants.push({
        mode,
        name: `semantic-info vs ${targetLabel} line ΔE`,
        observed: lineDe.toFixed(1),
        threshold: '>= 25.0',
        pass: lineDe >= 25
      });
    }
  }

  const groupOrder = [
    'Text on surfaces',
    'Chart labels & chrome',
    'Outcome text',
    'Semantic fills',
    'Semantic lines',
    'Series fills',
    'Series lines'
  ];

  const summary = groupOrder.map((group) => {
    const byMode = Object.fromEntries(
      MODES.map((mode) => {
        const subset = pairs.filter((p) => p.group === group && p.mode === mode);
        const worst = subset.reduce((min, cur) => (cur.ratio < min.ratio ? cur : min), subset[0]);
        return [mode, { count: subset.length, minRatio: worst.minRatio, worst }];
      })
    );
    return {
      group,
      threshold: byMode.light.minRatio,
      countPerMode: byMode.light.count,
      light: byMode.light.worst,
      dark: byMode.dark.worst,
      pass: pairs.filter((p) => p.group === group).every((p) => p.pass)
    };
  });

  const failures = [
    ...pairs
      .filter((p) => !p.pass)
      .map(
        (p) =>
          `[${p.mode}] ${p.group}: ${p.fgLabel} (${p.fgHex}) on ${p.bgLabel} (${p.bgHex}) = ${p.ratio.toFixed(2)}:1 < ${p.minRatio.toFixed(1)}:1`
      ),
    ...invariants
      .filter((inv) => !inv.pass)
      .map((inv) => `[${inv.mode}] ${inv.name}: ${inv.observed} (expected ${inv.threshold})`)
  ];

  return {
    pairs,
    invariants,
    summary,
    failures,
    ok: failures.length === 0
  };
}

export function formatContrastReport(result, { verbose = false } = {}) {
  const lines = [];
  const headers = [
    'Group',
    'Pairs',
    'Min',
    'Light min (worst pair)',
    'Dark min (worst pair)',
    'Status'
  ];
  const rows = result.summary.map((row) => [
    row.group,
    String(row.countPerMode * 2),
    `${row.threshold.toFixed(1)}:1`,
    `${row.light.ratio.toFixed(2)}:1 (${row.light.fgLabel} / ${row.light.bgLabel})`,
    `${row.dark.ratio.toFixed(2)}:1 (${row.dark.fgLabel} / ${row.dark.bgLabel})`,
    row.pass ? 'PASS' : 'FAIL'
  ]);
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => row[index].length))
  );
  const formatRow = (cols) => cols.map((col, i) => col.padEnd(widths[i])).join('  ');

  lines.push('ScopeView Design Token Contrast Audit (WCAG 2.1 AA)');
  lines.push(formatRow(headers));
  lines.push(widths.map((w) => '-'.repeat(w)).join('  '));
  for (const row of rows) lines.push(formatRow(row));

  lines.push('');
  lines.push('Palette separation & severity ordering:');
  for (const inv of result.invariants) {
    lines.push(
      `  [${inv.pass ? 'PASS' : 'FAIL'}] (${inv.mode}) ${inv.name}: ${inv.observed} (${inv.threshold})`
    );
  }

  if (verbose) {
    lines.push('');
    lines.push('All audited foreground/background pairs:');
    for (const pair of result.pairs) {
      lines.push(
        `  [${pair.pass ? 'PASS' : 'FAIL'}] (${pair.mode}) ${pair.fgLabel} (${pair.fgHex}) on ${pair.bgLabel} (${pair.bgHex}): ${pair.ratio.toFixed(2)}:1 >= ${pair.minRatio.toFixed(1)}:1`
      );
    }
  }

  if (!result.ok) {
    lines.push('');
    lines.push(
      `Contrast audit FAILED (${result.failures.length} violation${result.failures.length === 1 ? '' : 's'}):`
    );
    for (const failure of result.failures) lines.push(`  - ${failure}`);
  } else {
    lines.push('');
    lines.push(
      `Contrast audit passed: ${result.pairs.length} pairs + ${result.invariants.length} invariants verified across light & dark themes.`
    );
  }
  return lines.join('\n');
}

export function assertDesignTokenContrast(document) {
  const result = auditDesignTokenContrast(document);
  if (!result.ok) {
    throw new Error(
      `Design token contrast gate failed (${result.failures.length} violation${result.failures.length === 1 ? '' : 's'}):\n${result.failures.map((f) => `  - ${f}`).join('\n')}`
    );
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const document = JSON.parse(
    await readFile(resolve(root, 'src/theme/design-tokens.json'), 'utf8')
  );
  const result = auditDesignTokenContrast(document);
  console.log(formatContrastReport(result, { verbose: process.argv.includes('--verbose') }));
  if (!result.ok) process.exit(1);
}
