import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';
import { generateTokens } from './tokens.mjs';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const entries = {};
for (const [subpath, target] of Object.entries(pkg.exports)) {
  if (!target?.import?.startsWith('./dist/')) continue;
  const name = target.import.match(/^\.\/dist\/([a-z][a-z0-9-]*)\.js$/)?.[1];
  assert.ok(name, `Invalid library entry: ${subpath}`);
  assert.equal(target.types, `./dist/${name}.d.ts`, `Mismatched declaration: ${subpath}`);
  entries[name] = `src/${name}.ts`;
}
await generateTokens({ check: true });
await rm('dist', { recursive: true, force: true });
// Preserve native light-dark() so the host color-scheme selects the colors.
const cssTarget = ['chrome123', 'edge123', 'firefox121', 'safari17.5'];
const define = { 'process.env.NODE_ENV': JSON.stringify('production') };

const coreBaseModules = [
  'src/views/interactions.ts',
  'src/views/host.ts',
  'src/ui/dom.ts',
  'src/data/semantics.ts',
  'src/data/validation.ts',
  'src/data/integer-format.ts',
  'src/theme/config.ts',
  'src/theme/visual-tokens.ts'
];

const viewExternalMap = {
  ...Object.fromEntries(coreBaseModules.map((p) => [resolve(p), './core-base.js'])),
  [resolve('src/views/scalar.ts')]: './scalar-view.js',
  [resolve('src/element.ts')]: './element.js',
  [resolve('src/trace.ts')]: './trace.js',
  [resolve('src/flame.ts')]: './flame.js'
};

function externalize(keepResolvedPaths, map = viewExternalMap) {
  const keep = new Set(keepResolvedPaths.map((p) => resolve(p)));
  return {
    name: 'scopeview-externalize',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return null;
      const resolved = resolve(importer, '..', source.replace(/\.js$/, '.ts'));
      const target = map[resolved];
      if (target && !keep.has(resolved)) return { id: target, external: true };
      return null;
    }
  };
}

function virtualEntry(id, code) {
  return {
    name: 'scopeview-virtual-entry',
    enforce: 'pre',
    resolveId(source) {
      return source === id || source.endsWith(`/${id}`) ? `\0${id}` : null;
    },
    load(resolved) {
      return resolved === `\0${id}` ? code : null;
    }
  };
}

async function buildSingle(name, entryPath, plugins = []) {
  await build({
    configFile: false,
    logLevel: 'silent',
    define,
    plugins,
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      cssTarget,
      lib: { entry: entryPath, formats: ['es'], fileName: () => `${name}.js` }
    }
  });
}

// 1. Shared core-base (scalar + host + interactions singleton) and scalar-view.
const coreBaseId = 'virtual:scopeview-core-base';
await buildSingle('core-base', coreBaseId, [
  virtualEntry(
    coreBaseId,
    coreBaseModules.map((p) => `export * from ${JSON.stringify(resolve(p))};`).join('\n')
  )
]);
await buildSingle('scalar-view', 'src/views/scalar.ts', [externalize(['src/views/scalar.ts'])]);
await buildSingle('scalar', 'src/scalar.ts', [externalize(['src/scalar.ts'])]);

// 2. Standalone pure/headless/element entries (1 file each, or 2 for register -> element).
for (const name of ['index', 'canvas', 'runtime', 'styles', 'theme', 'tokens', 'element']) {
  await buildSingle(name, `src/${name}.ts`);
}
await buildSingle('register', 'src/register.ts', [
  externalize([], { [resolve('src/element.ts')]: './element.js' })
]);

const interactionsOnlyMap = {
  [resolve('src/views/interactions.ts')]: './core-base.js'
};

// 3. Direct bundled browser view subpaths (each fetches at most 3 static files directly from dist/).
for (const name of [
  'interactions',
  'trace',
  'flame',
  'chart-axis',
  'chart-scatter',
  'chart-donut',
  'chart-top-list',
  'chart-treemap',
  'chart'
]) {
  await buildSingle(name, `src/${name}.ts`, [externalize([], interactionsOnlyMap)]);
}
await buildSingle('headless', 'src/headless.ts', [
  externalize(['src/headless.ts', 'src/scalar.ts', 'src/trace.ts', 'src/flame.ts'])
]);

// 3. Lazy report loader with parallel 1-hop dynamic family/layout chunks.
await build({
  configFile: false,
  logLevel: 'silent',
  define,
  plugins: [externalize(['src/report.ts'])],
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    cssTarget,
    lib: {
      entry: { report: 'src/report.ts' },
      formats: ['es'],
      fileName: (_, name) => `${name}.js`
    },
    rolldownOptions: {
      output: {
        codeSplitting: {
          minSize: 0,
          groups: [
            {
              name: 'report-shared',
              test: /\/src\/(?!report\.|families\/metrics\/layout-(?:axis|scatter|donut|top-list|treemap)\.)/,
              priority: 20
            }
          ]
        }
      }
    }
  }
});

// 4. Offline HTML and classic scripts use the same all-family browser implementation.
await build({
  configFile: false,
  logLevel: 'silent',
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    cssTarget,
    minify: true,
    lib: {
      entry: entries.headless,
      name: 'ScopeView',
      formats: ['iife'],
      fileName: () => 'scopeview.js'
    }
  }
});

await mkdir('dist/fonts', { recursive: true });
const fontRoot = resolve('node_modules/@fontsource/inter');
let fontCSS = '';
for (const weight of [400, 600]) {
  const filename = `inter-latin-${weight}-normal.woff2`;
  await copyFile(`${fontRoot}/files/${filename}`, `dist/fonts/${filename}`);
  fontCSS += `@font-face{font-family:Inter;font-style:normal;font-weight:${weight};font-display:swap;src:url('./fonts/${filename}') format('woff2')}\n`;
}
await writeFile('dist/fonts.css', fontCSS);
await copyFile(`${fontRoot}/LICENSE`, 'dist/fonts/LICENSE');
await copyFile('LICENSE', 'dist/LICENSE');
await mkdir('dist/theme', { recursive: true });
await copyFile('src/theme/design-tokens.json', 'dist/theme/design-tokens.json');
