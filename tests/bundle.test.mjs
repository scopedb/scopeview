import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const directory = await mkdtemp(join(tmpdir(), 'scopeview-bundle-'));
after(() => rm(directory, { recursive: true, force: true }));
const installed = join(directory, 'node_modules/@scopedb/scopeview');
await mkdir(installed, { recursive: true });
await cp('dist', join(installed, 'dist'), { recursive: true });
await cp('package.json', join(installed, 'package.json'));
let sequence = 0;
async function consumer(source, format = 'iife') {
  const entry = join(directory, `consumer-${sequence++}.js`);
  await writeFile(entry, source);
  const result = await build({
    root: directory,
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: true,
      lib: { entry, name: 'Consumer', cssFileName: 'consumer', formats: [format] }
    }
  });
  return [result].flat().flatMap((item) => item.output);
}
const code = (output) =>
  output
    .filter((item) => item.type === 'chunk')
    .map((item) => item.code)
    .join('\n');
const size = (output) =>
  output.reduce(
    (bytes, item) => bytes + gzipSync(item.type === 'chunk' ? item.code : item.source).byteLength,
    0
  );

for (const [entry, limit] of Object.entries({
  scalar: 6.5,
  infer: 7.5,
  interactions: 11,
  'chart/table': 14,
  chart: 61,
  'chart/axis': 50,
  'chart/scatter': 41,
  'chart/donut': 41.5,
  'chart/top-list': 41.5,
  'chart/treemap': 41,
  'chart/heatmap': 42.5,
  'chart/waterfall': 44.5,
  svg: 61.5,
  trace: 33,
  flame: 32,
  headless: 75
})) {
  test(`${entry} stays within ${limit} KiB gzip as a complete consumer`, async () => {
    const output = await consumer(
      `import * as api from '@scopedb/scopeview/${entry}'; globalThis.api = api;`
    );
    const bytes = size(output);
    assert.ok(bytes <= limit * 1024, `${entry}: ${bytes} bytes gzip exceeds ${limit} KiB`);
    console.log(`${entry}: ${bytes} bytes gzip`);
  });
}

test('the root API executes without browser globals', async () => {
  const output = await consumer("import * as api from '@scopedb/scopeview'; globalThis.api = api;");
  const context = {};
  runInNewContext(code(output), context);
  assert.equal(typeof context.api.compileChart, 'function');
  assert.equal(typeof context.api.compileTrace, 'function');
  assert.equal(typeof context.api.compileProfile, 'function');
});

function retainedPackageExports(output) {
  const retained = new Map();
  for (const chunk of output) {
    if (chunk.type !== 'chunk') continue;
    for (const [id, module] of Object.entries(chunk.modules)) {
      if (id.includes('/node_modules/@scopedb/scopeview/dist/') && module.renderedLength > 0)
        retained.set(id, new Set(module.renderedExports));
    }
  }
  return retained;
}

test('unused imports vanish and both scalar import paths retain the same code', async () => {
  const unused = await consumer(
    "import { parseViewState } from '@scopedb/scopeview'; import '@scopedb/scopeview/scalar'; import { resolveTheme } from '@scopedb/scopeview/theme'; globalThis.marker = true;"
  );
  assert.equal(retainedPackageExports(unused).size, 0);
  assert.equal(
    unused.some((item) => item.type === 'asset'),
    false
  );
  const barrel = await consumer(
    "import { createScalar } from '@scopedb/scopeview/headless'; globalThis.used = createScalar;"
  );
  const direct = await consumer(
    "import { createScalar } from '@scopedb/scopeview/scalar'; globalThis.used = createScalar;"
  );
  // Identifier names and declaration order can change gzip size for identical live exports.
  const directExports = retainedPackageExports(direct);
  assert.ok(directExports.size > 0);
  assert.deepEqual(retainedPackageExports(barrel), directExports);
});

test('component definitions have no registration effect; a bare register import survives bundling', async () => {
  for (const [source, expected] of [
    ["import * as api from '@scopedb/scopeview/element'; globalThis.api = api;", []],
    ["import '@scopedb/scopeview/register';", ['scope-chart', 'scope-flame', 'scope-trace']]
  ]) {
    const registered = new Map();
    const context = {
      HTMLElement: class {},
      customElements: {
        get: (name) => registered.get(name),
        define: (name, ctor) => registered.set(name, ctor)
      }
    };
    runInNewContext(code(await consumer(source)), context);
    assert.deepEqual([...registered.keys()].sort(), expected);
    if (!expected.length) assert.equal(typeof context.api.ScopeChartElement, 'function');
  }
});

test('font CSS imports retain both font payloads', async () => {
  const output = await consumer("import '@scopedb/scopeview/fonts.css';");
  const css = output
    .filter((item) => item.type === 'asset' && item.fileName.endsWith('.css'))
    .map((item) => item.source)
    .join('\n');
  assert.equal([...css.matchAll(/@font-face/g)].length, 2);
  assert.equal([...css.matchAll(/data:font\/woff2;base64,/g)].length, 2);
});

test('the report entry defers chart code to one-hop dynamic imports', async () => {
  const output = await consumer(
    "import { createReport } from '@scopedb/scopeview/report'; globalThis.used = createReport;",
    'es'
  );
  const chunks = new Map(
    output.filter((item) => item.type === 'chunk').map((item) => [item.fileName, item])
  );
  const entry = output.find((item) => item.isEntry);
  const initial = new Set();
  function visit(name) {
    if (initial.has(name)) return;
    initial.add(name);
    for (const imported of chunks.get(name).imports) visit(imported);
  }
  visit(entry.fileName);
  assert.ok(size([...initial].map((name) => chunks.get(name))) <= 2048);
  assert.ok(entry.dynamicImports.length > 0 && entry.dynamicImports.length <= 10);
  // Every lazy chunk must resolve in one parallel hop (at most two loading levels total).
  for (const chunk of chunks.values()) {
    if (chunk.fileName === entry.fileName) continue;
    assert.deepEqual(
      chunk.dynamicImports,
      [],
      `${chunk.fileName} introduces nested dynamic imports: ${chunk.dynamicImports.join(', ')}`
    );
  }
  assert.ok(chunks.size > initial.size);
  assert.ok(size(output) > 20000);
});

test('direct ESM subpath imports fetch at most three static files from dist/', async () => {
  const pkg = JSON.parse(await readFile(resolve('package.json'), 'utf8'));
  const cache = new Map();
  async function staticImports(filePath) {
    if (cache.has(filePath)) return cache.get(filePath);
    const source = await readFile(filePath, 'utf8');
    const deps = new Set();
    for (const match of source.matchAll(
      /(?:^|[;\n])\s*(?:import|export)\b[^;\n]*?\bfrom\s*["'](\.[^"']+)["']/g
    )) {
      deps.add(resolve(dirname(filePath), match[1]));
    }
    for (const match of source.matchAll(/(?:^|[;\n])\s*import\s*["'](\.[^"']+)["']/g)) {
      deps.add(resolve(dirname(filePath), match[1]));
    }
    const list = [...deps];
    cache.set(filePath, list);
    return list;
  }
  for (const [subpath, target] of Object.entries(pkg.exports)) {
    if (!target?.import?.startsWith('./dist/')) continue;
    const seen = new Set();
    async function walk(filePath) {
      if (seen.has(filePath)) return;
      seen.add(filePath);
      for (const dep of await staticImports(filePath)) await walk(dep);
    }
    await walk(resolve(target.import));
    assert.ok(
      seen.size <= 3,
      `${subpath} fetches ${seen.size} static files directly from dist/ (max 3)`
    );
  }
});

test('cross-subpath imports share ChartValidationError identity and theme/host singletons', async () => {
  const rootApi = await import(resolve('dist/index.js'));
  const themeApi = await import(resolve('dist/theme.js'));
  const chartApi = await import(resolve('dist/chart.js'));
  const axisApi = await import(resolve('dist/chart-axis.js'));
  const scalarApi = await import(resolve('dist/scalar.js'));
  const headlessApi = await import(resolve('dist/headless.js'));

  const catchErr = (fn) => {
    try {
      fn();
      return null;
    } catch (error) {
      return error;
    }
  };

  // Validation errors thrown from any subpath must pass instanceof against root ChartValidationError.
  const themeErr = catchErr(() => themeApi.resolveTheme({ fontSize: 0 }));
  assert.ok(themeErr instanceof rootApi.ChartValidationError, 'theme error matches root class');
  const chartErr = catchErr(() => chartApi.createChart(null, { version: 99 }));
  assert.ok(chartErr instanceof rootApi.ChartValidationError, 'chart error matches root class');
  const axisErr = catchErr(() => axisApi.createChart(null, { version: 99 }));
  assert.ok(axisErr instanceof rootApi.ChartValidationError, 'chart/axis error matches root class');
  const scalarErr = catchErr(() => scalarApi.createScalar(null, { value: '1' }, { bad: true }));
  assert.ok(scalarErr instanceof rootApi.ChartValidationError, 'scalar error matches root class');
  const headlessErr = catchErr(() => headlessApi.createVisualization(null, { version: 99 }));
  assert.ok(
    headlessErr instanceof rootApi.ChartValidationError,
    'headless error matches root class'
  );
  // Shared theme utilities resolve consistently across subpaths.
  assert.equal(themeApi.resolveTheme({ mode: 'dark' }).mode, 'dark');
});

test('the shipped standalone script stays within 74 KiB gzip', async () => {
  assert.ok(gzipSync(await readFile(resolve('dist/scopeview.js'))).byteLength <= 74 * 1024);
});
