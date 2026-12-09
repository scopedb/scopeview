import { compactFormat, formatInspectionNumber } from '../../data/compact-format.js';
import { DEFAULT_LOCALE, normalizedLocale } from '../../data/number-format.js';
import {
  formatUnitAxisTick,
  formatUnitReading,
  resolveUnitFamily,
  type UnitFamily
} from '../../data/unit-format.js';
import { fail } from '../../data/validation.js';

export type Domain = readonly [number, number];
export interface NumericAxis {
  domain: Domain;
  ticks: number[];
  labels: string[];
}

export function extent(values: readonly number[]): [number, number] {
  let min = Infinity,
    max = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value))
      throw new Error('The plotted range exceeds finite number precision.');
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return min === Infinity ? [0, 1] : [min, max];
}

/** Normalize first so both subnormal values and opposite 1e308 endpoints remain finite. */
export function linear(domain: Domain, range: Domain): (value: number) => number {
  const unit = Math.max(Math.abs(domain[0]), Math.abs(domain[1])) || 1;
  const lower = domain[0] / unit,
    span = domain[1] / unit - lower;
  return (value) => {
    const ratio = span === 0 ? 0.5 : (value / unit - lower) / span;
    return range[0] + ratio * (range[1] - range[0]);
  };
}

/** Linear axes only. Round tick positions, never the observations or inspection values. */
export function numericAxis(
  values: readonly number[],
  count: number,
  zero = false,
  locale = DEFAULT_LOCALE
): NumericAxis {
  let [min, max] = extent(values);
  if (zero) {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  const nonnegative = min >= 0,
    nonpositive = max <= 0;
  const pad =
    min === max ? Math.abs(min) * 0.1 || (min ? Number.MIN_VALUE : 1) : max * 0.04 - min * 0.04;
  const lower = min - pad,
    upper = max + pad;
  min = Number.isFinite(lower) ? lower : min;
  max = Number.isFinite(upper) ? upper : max;
  if (nonnegative) min = Math.max(0, min);
  if (nonpositive) max = Math.min(0, max);
  if (min === max) {
    min = 0;
    max = 1;
  }
  const rough = max / count - min / count;
  const unit = 10 ** Math.floor(Math.log10(rough)) || Number.MIN_VALUE;
  const error = rough / unit;
  const step = (error >= 5 ? 5 : error >= 2 ? 2 : 1) * unit;
  const floor = Math.floor(min / step) * step,
    ceiling = Math.ceil(max / step) * step;
  if (Number.isFinite(floor)) min = floor;
  if (Number.isFinite(ceiling)) max = ceiling;
  const ticks: number[] = [];
  const first = Math.ceil(min / step);
  for (let i = 0; i < 20; i++) {
    const value = Number(((first + i) * step).toPrecision(15));
    if (!Number.isFinite(value) || value > max) break;
    if (value >= min && value !== ticks.at(-1)) ticks.push(value === 0 ? 0 : value);
  }
  if (ticks.length < 2) ticks.splice(0, ticks.length, min, max);
  const labels = ticks.map((value) => compactFormat(value, locale));
  if (new Set(labels).size !== labels.length) {
    for (let i = 0; i < ticks.length; i++) labels[i] = formatInspectionNumber(ticks[i], locale);
  }
  return { domain: [min, max], ticks, labels };
}

export type ScaleKind = 'linear' | 'log' | 'symlog';

export interface AxisScaleOptions {
  scale?: ScaleKind;
  /** Explicit lower bound; the domain starts exactly here. */
  min?: number;
  /** Explicit upper bound; the domain ends exactly here. */
  max?: number;
  /** Minimum upper extent; larger observations still extend the domain. */
  softMax?: number;
  /** Include zero in a linear or symlog domain. */
  zero?: boolean;
  locale?: string;
  unitFamily?: UnitFamily;
  /** Linear region half-width of the symlog transform, 1 by default. */
  symlogConstant?: number;
}

export interface ResolvedValueAxis extends NumericAxis {
  scale: ScaleKind;
  /** Map a value into `range`; non-positive values sit at the lower edge of a log axis. */
  project(value: number, range: Domain): number;
}

export const LOG_POSITIVE_MESSAGE =
  'Logarithmic scale requires positive values; use symlog for zero or negative data.';

const SCALE_KINDS: readonly ScaleKind[] = ['linear', 'log', 'symlog'];
const MAX_TICKS = 20;

function finiteOption(value: number | undefined, path: string): number | undefined {
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value)))
    fail(path, 'Expected a finite number.');
  return value;
}

function axisLabels(ticks: readonly number[], locale: string, unitFamily?: UnitFamily): string[] {
  const unique = (labels: string[]) => new Set(labels).size === labels.length;
  if (unitFamily) {
    const labels = ticks.map((value) => formatUnitAxisTick(value, unitFamily, locale));
    if (unique(labels)) return labels;
    // Exact readings keep the unit; widen fixed decimals until neighbors differ.
    let readings = ticks.map((value) => formatUnitReading(String(value), unitFamily, { locale }));
    for (let decimals = 3; !unique(readings) && decimals <= 8; decimals++)
      readings = ticks.map((value) =>
        formatUnitReading(String(value), unitFamily, { locale, decimals })
      );
    return readings;
  }
  const labels = ticks.map((value) => compactFormat(value, locale));
  return unique(labels) ? labels : ticks.map((value) => formatInspectionNumber(value, locale));
}

/** The padding numericAxis applies before rounding to its step. */
function paddedDomain(values: readonly number[], zero: boolean): [number, number] {
  let [min, max] = extent(values);
  if (zero) {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  const nonnegative = min >= 0,
    nonpositive = max <= 0;
  const pad =
    min === max ? Math.abs(min) * 0.1 || (min ? Number.MIN_VALUE : 1) : max * 0.04 - min * 0.04;
  const lower = min - pad,
    upper = max + pad;
  min = Number.isFinite(lower) ? lower : min;
  max = Number.isFinite(upper) ? upper : max;
  if (nonnegative) min = Math.max(0, min);
  if (nonpositive) max = Math.min(0, max);
  return min === max ? [0, 1] : [min, max];
}

function decimalStep(min: number, max: number, count: number): number {
  const rough = max / count - min / count;
  const unit = 10 ** Math.floor(Math.log10(rough)) || Number.MIN_VALUE;
  const error = rough / unit;
  return (error >= 5 ? 5 : error >= 2 ? 2 : 1) * unit;
}

/** Power-of-two multiples of B, KiB, MiB... so byte rulers read 256 KiB, 512 KiB, 1 MiB. */
function binaryStep(min: number, max: number, count: number): number {
  const rough = max / count - min / count;
  const unit = 1024 ** Math.max(0, Math.floor(Math.log(rough) / Math.log(1024)));
  return unit * 2 ** Math.max(0, Math.floor(Math.log2(rough / unit)));
}

function stepTicks(min: number, max: number, step: number): number[] {
  const ticks: number[] = [];
  const first = Math.ceil(min / step);
  for (let i = 0; i < MAX_TICKS; i++) {
    const value = Number(((first + i) * step).toPrecision(15));
    if (!Number.isFinite(value) || value > max) break;
    if (value >= min && value !== ticks.at(-1)) ticks.push(value === 0 ? 0 : value);
  }
  return ticks.length < 2 ? [min, max] : ticks;
}

function upperObservation(values: readonly number[]): number {
  return values.length ? extent(values)[1] : Number.NEGATIVE_INFINITY;
}

function linearAxis(
  values: readonly number[],
  count: number,
  options: AxisScaleOptions,
  locale: string
): ResolvedValueAxis {
  const { min, max, softMax, unitFamily } = options;
  const zero = options.zero ?? false;
  const observed = [...values];
  if (softMax !== undefined && upperObservation(values) < softMax) observed.push(softMax);
  if (min !== undefined) observed.push(min);
  if (max !== undefined) observed.push(max);
  let domain: Domain, ticks: number[];
  const [paddedMin, paddedMax] = paddedDomain(observed, zero);
  const binary = unitFamily === 'bytes-iec' && paddedMax - paddedMin >= 1024;
  if (min === undefined && max === undefined && !binary) {
    ({ domain, ticks } = numericAxis(observed, count, zero, locale));
  } else {
    const pick = binary ? binaryStep : decimalStep;
    let lower = paddedMin,
      upper = paddedMax;
    const step = pick(lower, upper, count);
    const floor = Math.floor(lower / step) * step,
      ceiling = Math.ceil(upper / step) * step;
    lower = min ?? (Number.isFinite(floor) ? floor : lower);
    upper = max ?? (Number.isFinite(ceiling) ? ceiling : upper);
    const explicit = min !== undefined || max !== undefined;
    domain = [lower, upper];
    ticks = stepTicks(lower, upper, explicit ? pick(lower, upper, count) : step);
  }
  const project = (value: number, range: Domain) => linear(domain, range)(value);
  return { scale: 'linear', domain, ticks, labels: axisLabels(ticks, locale, unitFamily), project };
}

/** Exact decimal literal so 1e-7 and 5e-3 never carry binary noise. */
function decade(mantissa: number, exponent: number): number {
  return Number(`${mantissa}e${exponent}`);
}

function thinDecades(exponents: number[], count: number): number[] {
  const stride = Math.max(1, Math.ceil(exponents.length / Math.max(1, count + 1)));
  return stride === 1 ? exponents : exponents.filter((_, index) => index % stride === 0);
}

function logAxis(
  values: readonly number[],
  count: number,
  options: AxisScaleOptions,
  locale: string
): ResolvedValueAxis {
  const { min, max, softMax, unitFamily } = options;
  if (min !== undefined && min <= 0) fail('options.min', LOG_POSITIVE_MESSAGE);
  if (max !== undefined && max <= 0) fail('options.max', LOG_POSITIVE_MESSAGE);
  extent(values);
  // Non-positive observations cannot be placed on a log axis; they clamp to the lower edge.
  const positive = values.filter((value) => value > 0);
  if (softMax !== undefined && softMax > 0 && upperObservation(positive) < softMax)
    positive.push(softMax);
  if (min !== undefined) positive.push(min);
  if (max !== undefined) positive.push(max);
  if (!positive.length) fail('values', LOG_POSITIVE_MESSAGE);
  const [low, high] = extent(positive);
  let lower = min ?? decade(1, Math.floor(Math.log10(low))),
    upper = max ?? decade(1, Math.ceil(Math.log10(high)));
  if (!Number.isFinite(upper)) upper = high;
  if (lower === 0) lower = low;
  if (lower >= upper) {
    if (max === undefined) upper = lower * 10;
    else lower = upper / 10;
  }
  const first = Math.ceil(Math.log10(lower) - 1e-9),
    last = Math.floor(Math.log10(upper) + 1e-9);
  const exponents: number[] = [];
  for (let k = first; k <= last; k++) exponents.push(k);
  const dense = Math.log10(upper) - Math.log10(lower) <= 3;
  let ticks: number[] = [];
  if (dense) {
    for (let k = first - 1; k <= last; k++)
      for (const mantissa of [1, 2, 5]) {
        const value = decade(mantissa, k);
        if (value >= lower * (1 - 1e-12) && value <= upper * (1 + 1e-12)) ticks.push(value);
      }
  } else ticks = thinDecades(exponents, count).map((k) => decade(1, k));
  if (ticks.length < 2) ticks = [lower, upper];
  const domain: Domain = [lower, upper];
  const base = Math.log10(lower),
    span = Math.log10(upper) - base;
  const project = (value: number, range: Domain) => {
    const ratio = value > 0 ? (span === 0 ? 0.5 : (Math.log10(value) - base) / span) : 0;
    return range[0] + ratio * (range[1] - range[0]);
  };
  return {
    scale: 'log',
    domain: [domain[0], domain[1]],
    ticks,
    labels: axisLabels(ticks, locale, unitFamily),
    project
  };
}

/** Bi-symmetric log: sign(v) * log10(1 + |v| / C), continuous through zero. */
export function symlogTransform(value: number, constant = 1): number {
  return Math.sign(value) * Math.log10(1 + Math.abs(value) / constant);
}

function symlogUpper(value: number): number {
  if (value > 0) return decade(1, Math.ceil(Math.log10(value) - 1e-12));
  if (value < 0) return -decade(1, Math.floor(Math.log10(-value) + 1e-12));
  return 0;
}

function symlogAxis(
  values: readonly number[],
  count: number,
  options: AxisScaleOptions,
  locale: string
): ResolvedValueAxis {
  const { min, max, softMax, unitFamily } = options;
  const constant = options.symlogConstant ?? 1;
  if (typeof constant !== 'number' || !Number.isFinite(constant) || constant <= 0)
    fail('options.symlogConstant', 'Expected a positive finite number.');
  const observed = [...values];
  if (softMax !== undefined && upperObservation(values) < softMax) observed.push(softMax);
  if (options.zero) observed.push(0);
  let [low, high] = extent(observed);
  if (low === high) {
    if (low > 0) low = 0;
    else if (high < 0) high = 0;
    else high = constant;
  }
  // Adding zero normalizes -0 so an all-positive or all-negative domain stays unsigned at zero.
  const lower = min ?? -symlogUpper(-low) + 0,
    upper = max ?? symlogUpper(high) + 0;
  const smallest = Math.floor(Math.log10(constant) + 1e-12);
  const positiveTop = upper > 0 ? Math.floor(Math.log10(upper) + 1e-9) : smallest - 1,
    negativeTop = lower < 0 ? Math.floor(Math.log10(-lower) + 1e-9) : smallest - 1;
  const exponents: number[] = [];
  for (let k = smallest; k <= Math.max(positiveTop, negativeTop); k++) exponents.push(k);
  const kept = thinDecades(exponents, Math.max(1, Math.ceil(count / 2)));
  const candidates = [
    ...kept.map((k) => -decade(1, k)).reverse(),
    0,
    ...kept.map((k) => decade(1, k))
  ];
  let ticks = candidates.filter((value) => value >= lower && value <= upper);
  if (ticks.length < 2) ticks = [lower, upper];
  const transform = (value: number) => symlogTransform(value, constant);
  const base = transform(lower),
    span = transform(upper) - base;
  const project = (value: number, range: Domain) => {
    const ratio = span === 0 ? 0.5 : (transform(value) - base) / span;
    return range[0] + ratio * (range[1] - range[0]);
  };
  return {
    scale: 'symlog',
    domain: [lower, upper],
    ticks: ticks.map((value) => (value === 0 ? 0 : value)),
    labels: axisLabels(ticks, locale, unitFamily),
    project
  };
}

/**
 * Value axis with linear, log (base 10) or symlog projection, explicit `min`/`max` bounds,
 * a `softMax` floor for the upper extent and unit-family tick labels. Without options it
 * matches `numericAxis(values, count)`.
 */
export function resolveValueAxis(
  values: readonly number[],
  count: number,
  options: AxisScaleOptions = {}
): ResolvedValueAxis {
  const scale = options.scale ?? 'linear';
  if (!SCALE_KINDS.includes(scale)) fail('options.scale', `Expected ${SCALE_KINDS.join(', ')}.`);
  const min = finiteOption(options.min, 'options.min'),
    max = finiteOption(options.max, 'options.max');
  finiteOption(options.softMax, 'options.softMax');
  if (min !== undefined && max !== undefined && min >= max)
    fail('options.min', 'Expected min to be less than max.');
  const locale = normalizedLocale(options.locale);
  if (options.unitFamily !== undefined) resolveUnitFamily(options.unitFamily, 'options.unitFamily');
  const ticks = Math.max(1, Math.floor(count) || 1);
  if (scale === 'log') return logAxis(values, ticks, options, locale);
  if (scale === 'symlog') return symlogAxis(values, ticks, options, locale);
  return linearAxis(values, count, options, locale);
}
