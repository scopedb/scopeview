import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const vitestBin = resolve('node_modules/.bin/vitest');

const TIMEZONES = ['UTC', 'Asia/Shanghai', 'America/St_Johns', 'America/New_York'];

const SUITES = [
  'tests/unit/families/metrics/timezone-invariants.test.ts',
  'tests/unit/families/metrics/gap-intervals.test.ts',
  'tests/unit/families/metrics/annotations.test.ts',
  'tests/unit/data/semantics.test.ts'
];

for (const tz of TIMEZONES) {
  test(`time-series, gap, annotation, and semantics suites pass under TZ=${tz}`, async () => {
    const { stdout, stderr } = await execFileAsync(
      vitestBin,
      ['run', '--no-file-parallelism', ...SUITES],
      {
        env: { ...process.env, TZ: tz },
        maxBuffer: 4 * 1024 * 1024
      }
    );
    assert.match(stdout + stderr, /Test Files\s+4 passed \(4\)/);
  });
}
