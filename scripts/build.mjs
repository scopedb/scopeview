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
  'src/composition/store.ts',
  'src/views/interactions.ts',
  'src/views/host.ts',
  'src/ui/dom.ts',
  'src/data/semantics.ts',
  'src/data/sparkline.ts',
  'src/data/validation.ts',
  'src/data/integer-format.ts',
  'src/data/number-format.ts',
  'src/theme/config.ts',
  'src/theme/visual-tokens.ts'
];

const coreBaseMap = Object.fromEntries(coreBaseModules.map((p) => [resolve(p), './core-base.js']));
const scalarExternalMap = {
  ...coreBaseMap,
  [resolve('src/views/scalar.ts')]: './scalar-view.js'
};
const viewExternalMap = {
  ...scalarExternalMap,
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

async function buildSingle(name, entryPath, plugins = [], rolldownOptions = undefined) {
  await build({
    configFile: false,
    logLevel: 'silent',
    define,
    plugins,
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      cssTarget,
      lib: { entry: entryPath, formats: ['es'], fileName: () => `${name}.js` },
      ...(rolldownOptions ? { rolldownOptions } : {})
    }
  });
}

// 1. Shared core-base (ChartValidationError, theme, host, interactions singletons) and scalar-view.
const coreBaseId = 'virtual:scopeview-core-base';
await buildSingle('core-base', coreBaseId, [
  virtualEntry(
    coreBaseId,
    coreBaseModules.map((p) => `export * from ${JSON.stringify(resolve(p))};`).join('\n')
  )
]);
await buildSingle('scalar-view', 'src/views/scalar.ts', [
  externalize(['src/views/scalar.ts'], coreBaseMap)
]);

// 2. Build every public subpath derived directly from package.json exports, sharing core-base so
// instanceof checks and module singletons (ChartValidationError, theme, host, interactions) stay unified.
for (const [name, entryPath] of Object.entries(entries)) {
  if (name === 'report') continue;
  if (name === 'element') {
    await buildSingle(name, entryPath, [externalize([entryPath], coreBaseMap)], {
      output: { codeSplitting: false }
    });
  } else if (name === 'register') {
    await buildSingle(name, entryPath, [
      externalize([entryPath], { ...coreBaseMap, [resolve('src/element.ts')]: './element.js' })
    ]);
  } else if (name === 'scalar' || name === 'headless') {
    await buildSingle(name, entryPath, [externalize([entryPath], scalarExternalMap)]);
  } else {
    await buildSingle(name, entryPath, [externalize([entryPath], coreBaseMap)]);
  }
}

// 3. Lazy report loader with parallel 1-hop dynamic family/layout chunks.
assert.ok(entries.report, 'Expected report entry in package.json exports.');
await build({
  configFile: false,
  logLevel: 'silent',
  define,
  plugins: [externalize(['src/report.ts'], viewExternalMap)],
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    cssTarget,
    lib: {
      entry: { report: entries.report },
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
              test: /\/src\/(?!report\.|families\/metrics\/layout-(?:axis|scatter|donut|top-list|treemap|heatmap|waterfall)\.)/,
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
  fontCSS += `@font-face{font-family:Inter;font-style:normal;font-weight:${weight};font-display:swap;font-feature-settings:'tnum';src:url('./fonts/${filename}') format('woff2')}\n`;
}
await writeFile('dist/fonts.css', fontCSS);
await copyFile(`${fontRoot}/LICENSE`, 'dist/fonts/LICENSE');
await copyFile('LICENSE', 'dist/LICENSE');
await mkdir('dist/theme', { recursive: true });
await copyFile('src/theme/design-tokens.json', 'dist/theme/design-tokens.json');
