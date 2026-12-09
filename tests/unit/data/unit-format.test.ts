import { describe, expect, it } from 'vitest';
import {
  formatUnitAxisTick,
  formatUnitReading,
  isUnitFamily,
  resolveUnitFamily,
  UNIT_FAMILIES
} from '../../../src/data/unit-format.js';
import { ChartValidationError } from '../../../src/data/validation.js';

const MINUS = '−';

describe('unit families', () => {
  it('lists every supported family', () => {
    expect(UNIT_FAMILIES).toEqual([
      'bytes-iec',
      'bytes-si',
      'duration-ns',
      'duration-ms',
      'duration-s',
      'percent',
      'percent-ratio',
      'currency-usd',
      'rate'
    ]);
    expect(isUnitFamily('bytes-iec')).toBe(true);
    expect(isUnitFamily('bytes')).toBe(false);
    expect(() => resolveUnitFamily('bytes')).toThrow(ChartValidationError);
  });
});

describe('formatUnitAxisTick', () => {
  it('scales binary bytes with trimmed compact decimals', () => {
    const f = (value: number) => formatUnitAxisTick(value, 'bytes-iec');
    expect([0, -0, 512, 1536, 1048575, 1073741824, 1024 ** 5 * 3].map(f)).toEqual([
      '0 B',
      '0 B',
      '512 B',
      '1.5 KiB',
      '1 MiB',
      '1 GiB',
      '3 PiB'
    ]);
    expect(f(-1536)).toBe(`${MINUS}1.5 KiB`);
  });

  it('scales decimal bytes', () => {
    const f = (value: number) => formatUnitAxisTick(value, 'bytes-si');
    expect([999, 1000, 1536, 2.5e6, 7e9, 1.2e12, 4e15].map(f)).toEqual([
      '999 B',
      '1 kB',
      '1.54 kB',
      '2.5 MB',
      '7 GB',
      '1.2 TB',
      '4 PB'
    ]);
  });

  it('scales durations from nanoseconds, milliseconds and seconds', () => {
    const ns = (value: number) => formatUnitAxisTick(value, 'duration-ns');
    expect([0, 999, 1500, 2.5e6, 1.5e9, 90e9, 7200e9, 172800e9].map(ns)).toEqual([
      '0 ns',
      '999 ns',
      '1.5 µs',
      '2.5 ms',
      '1.5 s',
      '1.5 min',
      '2 h',
      '2 d'
    ]);
    const ms = (value: number) => formatUnitAxisTick(value, 'duration-ms');
    expect([0, 0.25, 250, 1500, 90_000, 5_400_000, 172_800_000].map(ms)).toEqual([
      '0 ms',
      '250 µs',
      '250 ms',
      '1.5 s',
      '1.5 min',
      '1.5 h',
      '2 d'
    ]);
    const s = (value: number) => formatUnitAxisTick(value, 'duration-s');
    expect([0, 0.0005, 0.25, 30, 90, 5400, 172800].map(s)).toEqual([
      '0 s',
      '500 µs',
      '250 ms',
      '30 s',
      '1.5 min',
      '1.5 h',
      '2 d'
    ]);
  });

  it('promotes a tier when rounding reaches its boundary', () => {
    expect(formatUnitAxisTick(59_999, 'duration-ms')).toBe('1 min');
    expect(formatUnitAxisTick(1023.999 * 1024, 'bytes-iec')).toBe('1 MiB');
  });

  it('formats percentages, currency and rates compactly', () => {
    expect(formatUnitAxisTick(42.5, 'percent')).toBe('42.5%');
    expect(formatUnitAxisTick(0.425, 'percent-ratio')).toBe('42.5%');
    expect(formatUnitAxisTick(0.07, 'percent-ratio')).toBe('7%');
    expect(formatUnitAxisTick(0, 'currency-usd')).toBe('$0');
    expect(formatUnitAxisTick(1234, 'currency-usd')).toBe('$1.2K');
    expect(formatUnitAxisTick(3.4e6, 'currency-usd')).toBe('$3.4M');
    expect(formatUnitAxisTick(1.1e9, 'currency-usd')).toBe('$1.1B');
    expect(formatUnitAxisTick(-12.5, 'currency-usd')).toBe(`${MINUS}$12.5`);
    expect(formatUnitAxisTick(12.4, 'rate')).toBe('12.4/s');
    expect(formatUnitAxisTick(1500, 'rate')).toBe('1.5K/s');
    expect(formatUnitAxisTick(2.3e6, 'rate')).toBe('2.3M/s');
  });

  it('keeps the absence grammar and explicit locales', () => {
    expect(formatUnitAxisTick(Number.NaN, 'bytes-iec')).toBe('—');
    expect(formatUnitAxisTick(Number.POSITIVE_INFINITY, 'rate')).toBe('—');
    expect(formatUnitAxisTick(1536, 'bytes-iec', 'de-DE')).toBe('1,5 KiB');
  });
});

describe('formatUnitReading', () => {
  it('reads NULL, missing and unsigned zero', () => {
    expect(formatUnitReading(null, 'bytes-iec')).toBe('NULL');
    expect(formatUnitReading('NaN', 'bytes-iec')).toBe('—');
    expect(formatUnitReading('-Infinity', 'percent')).toBe('—');
    expect(formatUnitReading('not a number', 'rate')).toBe('—');
    expect(formatUnitReading('-0', 'bytes-iec')).toBe('0 B');
    expect(formatUnitReading('-0.0', 'percent')).toBe('0%');
    expect(formatUnitReading('0', 'duration-ms')).toBe('0 ms');
    expect(formatUnitReading('0', 'duration-ms', { decimals: 1 })).toBe('0.0 ms');
  });

  it('reads bytes with trimmed or configured decimals', () => {
    expect(formatUnitReading('512', 'bytes-iec')).toBe('512 B');
    expect(formatUnitReading('1536', 'bytes-iec')).toBe('1.5 KiB');
    expect(formatUnitReading('1536', 'bytes-iec', { decimals: 2 })).toBe('1.50 KiB');
    expect(formatUnitReading('1073741824', 'bytes-iec')).toBe('1 GiB');
    expect(formatUnitReading('1500', 'bytes-si')).toBe('1.5 kB');
    expect(formatUnitReading('-1536', 'bytes-iec')).toBe(`${MINUS}1.5 KiB`);
  });

  it('scales integers beyond 2^53 exactly through BigInt', () => {
    // 2^60 + 1 bytes is exactly 1,024 PiB plus one byte.
    expect(formatUnitReading('1152921504606846977', 'bytes-iec', { decimals: 0 })).toBe(
      '1,024 PiB'
    );
    expect(formatUnitReading('123456789012345678901234567', 'bytes-si')).toBe(
      '123,456,789,012.35 PB'
    );
    expect(formatUnitReading('9007199254740993', 'duration-ns', { decimals: 4 })).toBe(
      '104.2500 d'
    );
  });

  it('reads durations', () => {
    expect(formatUnitReading('1500', 'duration-ns')).toBe('1.5 µs');
    expect(formatUnitReading('0.425', 'duration-ms')).toBe('425 µs');
    expect(formatUnitReading('1234', 'duration-ms')).toBe('1.23 s');
    expect(formatUnitReading('0.0425', 'duration-s')).toBe('42.5 ms');
    expect(formatUnitReading('7200', 'duration-s')).toBe('2 h');
    expect(formatUnitReading('0.000001', 'duration-ns')).toBe('<0.01 ns');
  });

  it('reads percentages exactly', () => {
    expect(formatUnitReading('42.5', 'percent')).toBe('42.5%');
    expect(formatUnitReading('0.425', 'percent-ratio')).toBe('42.5%');
    expect(formatUnitReading('1', 'percent-ratio')).toBe('100%');
    expect(formatUnitReading('4.25e-1', 'percent-ratio')).toBe('42.5%');
    expect(formatUnitReading('0.12345', 'percent-ratio', { decimals: 1 })).toBe('12.3%');
  });

  it('reads US dollars with two decimals by default', () => {
    expect(formatUnitReading('0', 'currency-usd')).toBe('$0');
    expect(formatUnitReading('1234.56', 'currency-usd')).toBe('$1,234.56');
    expect(formatUnitReading('-12.5', 'currency-usd')).toBe(`${MINUS}$12.50`);
    expect(formatUnitReading('0.001', 'currency-usd')).toBe('<$0.01');
    expect(formatUnitReading('1234', 'currency-usd', { decimals: 0 })).toBe('$1,234');
  });

  it('reads rates exactly with a configurable denominator', () => {
    expect(formatUnitReading('1500', 'rate')).toBe('1,500/s');
    expect(formatUnitReading('12.4', 'rate', { rateUnit: 'min' })).toBe('12.4/min');
    expect(formatUnitReading('2.345', 'rate', { decimals: 1 })).toBe('2.3/s');
  });

  it('applies the locale and validates decimals', () => {
    expect(formatUnitReading('1234.5', 'currency-usd', { locale: 'de-DE' })).toBe('$1.234,50');
    expect(() => formatUnitReading('1', 'bytes-iec', { decimals: 9 })).toThrow(
      ChartValidationError
    );
  });
});
