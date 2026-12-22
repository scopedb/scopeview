import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8'
};

async function startStaticServer(rootDir) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const rawUrl = (req.url ?? '/').split('?')[0];
    const rel = rawUrl === '/' ? '/index.html' : rawUrl;
    const filePath = resolve(rootDir, `.${rel}`);
    if (!filePath.startsWith(rootDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    try {
      const bytes = await readFile(filePath);
      requests.push(rel);
      res.writeHead(200, {
        'content-type': MIME_TYPES[extname(filePath)] ?? 'application/octet-stream'
      });
      res.end(bytes);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    requests,
    close: () => new Promise((resolveClose) => server.close(resolveClose))
  };
}

/**
 * Layer 4 real-consumer integration checks against the packed & offline-installed npm tarball:
 * 1. Node SSR / compiler multi-subpath import + instanceof parity
 * 2. Vite production bundle multi-subpath consumer (instanceof, theme, Canvas/scalar paint, gzip budget)
 * 3. Direct browser native ESM (<script type="importmap">) consumer (instanceof, <= 3 HTTP files/subpath)
 */
export async function observeRealConsumers(browser, fixture) {
  // 1. Node SSR consumer importing multiple subpaths without browser globals.
  const ssrScript = resolve(fixture.consumer, 'ssr-consumer.mjs');
  await writeFile(
    ssrScript,
    `
import assert from 'node:assert/strict';
import { ChartValidationError, compileChart, snapshot, bind, parseViewSpec } from '@scopedb/scopeview';
import { renderViewToSvg } from '@scopedb/scopeview/svg';
import { resolveTheme } from '@scopedb/scopeview/theme';
import { createEmbed } from '@scopedb/scopeview/embed';
import { createScalar } from '@scopedb/scopeview/scalar';
import { createChart } from '@scopedb/scopeview/chart';
import { createChart as createAxisChart } from '@scopedb/scopeview/chart/axis';
import { createVisualization } from '@scopedb/scopeview/headless';

const capture = (fn) => {
  try {
    fn();
    return null;
  } catch (error) {
    return error;
  }
};

assert.ok(capture(() => resolveTheme({ fontSize: 0 })) instanceof ChartValidationError, 'theme instanceof');
assert.ok(capture(() => createChart(null, { version: 99 })) instanceof ChartValidationError, 'chart instanceof');
assert.ok(capture(() => createAxisChart(null, { version: 99 })) instanceof ChartValidationError, 'chart/axis instanceof');
assert.ok(capture(() => createScalar(null, { value: '1' }, { bad: true })) instanceof ChartValidationError, 'scalar instanceof');
assert.ok(capture(() => createVisualization(null, { version: 99 })) instanceof ChartValidationError, 'headless instanceof');

const theme = resolveTheme({ mode: 'dark', fontSize: 14 });
assert.equal(theme.mode, 'dark');

const doc = {
  version: 1,
  title: 'SSR check',
  data: {
    fields: [
      { name: 'ts', data_type: 'timestamp' },
      { name: 'v', data_type: 'number' }
    ],
    rows: [
      ['2026-12-07T00:00:00Z', '10'],
      ['2026-12-07T00:01:00Z', '25']
    ]
  },
  spec: { visualization: 'line', encoding: { x: 'ts', y: ['v'] } }
};
const source = snapshot(doc.data, { scope: 'sample', revision: 'v1' });
const spec = parseViewSpec({ version: 1, root: { id: 'example', kind: 'chart', spec: doc.spec, source: 'sample' } });
const bound = bind(spec, { sample: source });
assert.ok(renderViewToSvg(bound, { width: 640, height: 240 }).includes('<svg'));
assert.throws(() => bind(spec, {}), ChartValidationError);
const compiled = compileChart(doc);
assert.equal(compiled.dataset.rows.length, 2);
const html = await createEmbed(doc, { theme: 'dark' });
assert.ok(html.includes('SSR check') && html.includes('application/json'));
let embedErr = null;
try {
  await createEmbed({ version: 99 });
} catch (error) {
  embedErr = error;
}
assert.ok(embedErr instanceof ChartValidationError, 'embed instanceof');
console.log(JSON.stringify({ ok: true, subpaths: 8, htmlBytes: html.length }));
`
  );
  const ssrRun = await fixture.run(process.execPath, [ssrScript]);
  const ssrResult = JSON.parse(ssrRun.stdout.trim());
  assert.equal(ssrResult.ok, true);

  // 2. Vite production bundle multi-subpath consumer.
  const viteDir = resolve(fixture.consumer, 'vite-app');
  await mkdir(viteDir, { recursive: true });
  await writeFile(
    resolve(viteDir, 'index.html'),
    `<!doctype html>
<html>
  <body style="margin:0;padding:16px">
    <div id="kpi" style="width:240px"></div>
    <div id="axis" style="width:520px;height:220px;--scope-chart-height:220px"></div>
    <script type="module" src="/main.js"></script>
  </body>
</html>
`
  );
  await writeFile(
    resolve(viteDir, 'main.js'),
    `
import { ChartValidationError } from '@scopedb/scopeview';
import { createChart } from '@scopedb/scopeview/chart/axis';
import { createScalar } from '@scopedb/scopeview/scalar';
import { resolveTheme } from '@scopedb/scopeview/theme';
import { enableInteractions } from '@scopedb/scopeview/interactions';

const capture = (fn) => {
  try {
    fn();
    return null;
  } catch (error) {
    return error;
  }
};

const instanceofChecks = {
  theme: capture(() => resolveTheme({ fontSize: 0 })) instanceof ChartValidationError,
  axis: capture(() => createChart(null, { version: 99 })) instanceof ChartValidationError,
  scalar: capture(() => createScalar(null, { value: '1' }, { bad: true })) instanceof ChartValidationError
};

const kpi = createScalar(
  document.getElementById('kpi'),
  {
    label: 'P99 Latency',
    value: '1420',
    display: { divisor: '1000', decimals: 2, unit: 's' },
    delta: { value: '-0.08', format: 'percent', polarity: 'lower-is-better' },
    sparkline: { values: ['1800', '1650', null, '1420'] }
  },
  { theme: 'light' }
);

const axis = createChart(
  document.getElementById('axis'),
  {
    version: 1,
    data: {
      fields: [
        { name: 'ts', data_type: 'timestamp' },
        { name: 'qps', data_type: 'number' }
      ],
      rows: [
        ['2026-12-07T00:00:00Z', '100'],
        ['2026-12-07T00:01:00Z', '140'],
        ['2026-12-07T00:02:00Z', '125'],
        ['2026-12-07T00:03:00Z', '180']
      ]
    },
    spec: { visualization: 'line', encoding: { x: 'ts', y: ['qps'] } },
    options: {
      annotations: [{ time: '2026-12-07T00:02:00Z', label: 'Deploy', kind: 'line' }]
    },
    semantics: {
      time: {
        kind: 'points',
        field: 'ts',
        gapIntervals: [
          { start: Date.UTC(2026, 11, 7, 0, 1, 15), end: Date.UTC(2026, 11, 7, 0, 1, 45), label: 'Gap' }
        ]
      }
    }
  },
  { theme: 'light' }
);
enableInteractions(axis);

window.__consumer = { kpi, axis, instanceofChecks };
`
  );

  const viteOutput = await build({
    root: viteDir,
    configFile: false,
    logLevel: 'silent',
    resolve: {
      alias: {}
    },
    build: {
      outDir: resolve(viteDir, 'dist'),
      emptyOutDir: true,
      minify: true
    }
  });
  const viteAssets = [viteOutput].flat().flatMap((item) => item.output);
  const viteGzipBytes = viteAssets.reduce(
    (sum, item) => sum + gzipSync(item.type === 'chunk' ? item.code : item.source).byteLength,
    0
  );
  // Single-chart axis + scalar + theme + interactions combined in a real Vite app stays <= 56 KiB gzip.
  assert.ok(
    viteGzipBytes <= 56 * 1024,
    `Vite multi-subpath consumer gzip size ${viteGzipBytes} exceeds 56 KiB`
  );

  const viteServer = await startStaticServer(resolve(viteDir, 'dist'));
  const esmServer = await startStaticServer(fixture.consumer);
  try {
    // Verify Vite consumer in Chromium.
    const vitePage = await browser.newPage({ viewport: { width: 900, height: 600 } });
    const viteErrors = [];
    vitePage.on('pageerror', (err) => viteErrors.push(err.message));
    await vitePage.goto(viteServer.baseUrl);
    await vitePage.waitForFunction(() => Boolean(window.__consumer));
    await vitePage.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );

    const viteCheck = await vitePage.evaluate(async () => {
      const { kpi, axis, instanceofChecks } = window.__consumer;
      const kpiRoot = document.querySelector('#kpi .scopeview-view').shadowRoot;
      const axisRoot = document.querySelector('#axis .scopeview-view').shadowRoot;
      const canvas = axisRoot.querySelector('canvas[data-layer=marks]');
      const beforeUrl = canvas.toDataURL();
      const kpiCanvases = kpiRoot.querySelectorAll('canvas').length;
      const kpiHasSparkline = kpiRoot.querySelectorAll('svg.value-sparkline').length === 1;
      kpi.theme = 'dark';
      axis.theme = 'dark';
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const afterUrl = canvas.toDataURL();
      const darkTheme = document.querySelector('#axis .scopeview-view').dataset.theme;
      return {
        instanceofChecks,
        kpiCanvases,
        kpiHasSparkline,
        paintedChangedOnTheme: beforeUrl !== afterUrl,
        darkTheme
      };
    });
    assert.deepEqual(viteErrors, [], `Vite consumer page errors: ${viteErrors.join('; ')}`);
    assert.deepEqual(viteCheck.instanceofChecks, { theme: true, axis: true, scalar: true });
    assert.equal(viteCheck.kpiCanvases, 0);
    assert.equal(viteCheck.kpiHasSparkline, true);
    assert.equal(viteCheck.paintedChangedOnTheme, true);
    assert.equal(viteCheck.darkTheme, 'dark');
    await vitePage.close();

    // 3. Direct browser native ESM (<script type="importmap">) consumer without a bundler.
    const pkg = fixture.pkg;
    const imports = {};
    for (const [subpath, target] of Object.entries(pkg.exports)) {
      const importPath = typeof target === 'string' ? target : target?.import;
      if (!importPath?.startsWith('./dist/')) continue;
      const key = subpath === '.' ? pkg.name : `${pkg.name}${subpath.slice(1)}`;
      imports[key] = `/node_modules/${pkg.name}/${importPath.slice(2)}`;
    }

    await writeFile(
      resolve(fixture.consumer, 'native-esm-axis.html'),
      `<!doctype html>
<html>
  <head>
    <script type="importmap">${JSON.stringify({ imports })}</script>
  </head>
  <body style="margin:0;padding:16px">
    <div id="axis" style="width:520px;height:220px;--scope-chart-height:220px"></div>
    <script type="module">
      import { createChart } from '@scopedb/scopeview/chart/axis';
      const view = createChart(document.getElementById('axis'), {
        version: 1,
        data: {
          fields: [
            { name: 'ts', data_type: 'timestamp' },
            { name: 'v', data_type: 'number' }
          ],
          rows: [
            ['2026-12-07T00:00:00Z', '10'],
            ['2026-12-07T00:01:00Z', '30']
          ]
        },
        spec: { visualization: 'line', encoding: { x: 'ts', y: ['v'] } }
      });
      window.__nativeAxisReady = true;
    </script>
  </body>
</html>
`
    );

    await writeFile(
      resolve(fixture.consumer, 'native-esm-multi.html'),
      `<!doctype html>
<html>
  <head>
    <script type="importmap">${JSON.stringify({ imports })}</script>
  </head>
  <body style="margin:0;padding:16px">
    <div id="kpi" style="width:240px"></div>
    <div id="axis" style="width:520px;height:220px;--scope-chart-height:220px"></div>
    <script type="module">
      import { ChartValidationError, snapshot, bind } from '@scopedb/scopeview';
      import { mount } from '@scopedb/scopeview/browser';
      import { createChart } from '@scopedb/scopeview/chart/axis';
      import { createScalar } from '@scopedb/scopeview/scalar';
      import { resolveTheme } from '@scopedb/scopeview/theme';
      import { createVisualization } from '@scopedb/scopeview/headless';
      import { enableInteractions } from '@scopedb/scopeview/interactions';

      const capture = (fn) => {
        try { fn(); return null; } catch (error) { return error; }
      };
      createScalar(document.getElementById('kpi'), { label: 'OK', value: '42' });
      const axisView = createChart(document.getElementById('axis'), {
        version: 1,
        data: {
          fields: [{ name: 'ts', data_type: 'timestamp' }, { name: 'v', data_type: 'number' }],
          rows: [['2026-12-07T00:00:00Z', '10'], ['2026-12-07T00:01:00Z', '30']]
        },
        spec: { visualization: 'line', encoding: { x: 'ts', y: ['v'] } }
      });
      const host = document.body.appendChild(document.createElement('div'));
      const sample = snapshot({
        fields: [{ name: 'ts', data_type: 'timestamp' }, { name: 'v', data_type: 'number' }],
        rows: [['2026-12-07T00:00:00Z', '10'], ['2026-12-07T00:01:00Z', '30']]
      }, { scope:'demo', revision:'1', semantics:{time:{kind:'buckets', field:'ts', intervalMs:60000, coverage:'complete'}} });
      const trend = {kind:'chart', id:'a', source:'sample', linkTime:'m', spec:{visualization:'line',encoding:{x:'ts',y:['v']}}};
      const ui = mount(host, bind({version:1, root:trend}, {sample}));
      const root = host.firstElementChild.shadowRoot;
      for (const key of ['End', 'Enter']) root.querySelector('.scopeview-view').shadowRoot.querySelector('.canvas')
        .dispatchEvent(new KeyboardEvent('keydown', {key, bubbles:true}));
      await ui.update(bind({version:1, root:{id:'both',kind:'group', direction:'row',
        children:[trend,{...trend, id:'b'}]}}, {sample}));
      const linked = [...host.firstElementChild.shadowRoot.querySelectorAll('output')];
      const composed = linked.length === 2 && linked.every(o=>o.textContent.includes('00:01') && o.textContent.includes('30'));
      ui.dispose();
      const stopInteractions = enableInteractions(axisView);
      window.__nativeMulti = {
        composed,
        theme: capture(() => resolveTheme({ fontSize: 0 })) instanceof ChartValidationError,
        axis: capture(() => createChart(null, { version: 99 })) instanceof ChartValidationError,
        scalar: capture(() => createScalar(null, { value: '1' }, { bad: true })) instanceof ChartValidationError,
        headless: capture(() => createVisualization(null, { version: 99 })) instanceof ChartValidationError,
        sharedInteractionHost: typeof stopInteractions === 'function'
      };
    </script>
  </body>
</html>
`
    );

    // First verify single-subpath native ESM HTTP file count <= 3.
    esmServer.requests.length = 0;
    const esmAxisPage = await browser.newPage({ viewport: { width: 800, height: 400 } });
    const esmAxisErrors = [];
    esmAxisPage.on('pageerror', (err) => esmAxisErrors.push(err.message));
    await esmAxisPage.goto(`${esmServer.baseUrl}/native-esm-axis.html`);
    await esmAxisPage.waitForFunction(() => Boolean(window.__nativeAxisReady));
    await esmAxisPage.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );
    const axisJsFiles = esmServer.requests.filter((url) => url.endsWith('.js'));
    assert.deepEqual(esmAxisErrors, [], `Native ESM axis errors: ${esmAxisErrors.join('; ')}`);
    assert.ok(
      axisJsFiles.length > 0 && axisJsFiles.length <= 3,
      `Native browser ESM /chart/axis fetched ${axisJsFiles.length} JS files (max 3): ${axisJsFiles.join(', ')}`
    );
    await esmAxisPage.close();

    // Next verify multi-subpath native ESM instanceof identity + rendering.
    const esmMultiPage = await browser.newPage({ viewport: { width: 800, height: 500 } });
    const esmMultiErrors = [];
    esmMultiPage.on('pageerror', (err) => esmMultiErrors.push(err.message));
    await esmMultiPage.goto(`${esmServer.baseUrl}/native-esm-multi.html`);
    await esmMultiPage.waitForFunction(() => Boolean(window.__nativeMulti));
    await esmMultiPage.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );
    const nativeMulti = await esmMultiPage.evaluate(() => ({
      checks: window.__nativeMulti,
      kpiCanvases: document
        .querySelector('#kpi .scopeview-view')
        .shadowRoot.querySelectorAll('canvas').length,
      axisHasCanvas: Boolean(
        document
          .querySelector('#axis .scopeview-view')
          .shadowRoot.querySelector('canvas[data-layer=marks]')
      )
    }));
    assert.deepEqual(esmMultiErrors, [], `Native ESM multi errors: ${esmMultiErrors.join('; ')}`);
    assert.deepEqual(nativeMulti.checks, {
      composed: true,
      theme: true,
      axis: true,
      scalar: true,
      headless: true,
      sharedInteractionHost: true
    });
    assert.equal(nativeMulti.kpiCanvases, 0);
    assert.equal(nativeMulti.axisHasCanvas, true);
    await esmMultiPage.close();

    fixture.report.realConsumers = {
      ssr: ssrResult,
      vite: { gzipBytes: viteGzipBytes, ...viteCheck },
      nativeEsm: { axisJsFiles, ...nativeMulti }
    };
    await fixture.save();
  } finally {
    await viteServer.close();
    await esmServer.close();
  }
}
