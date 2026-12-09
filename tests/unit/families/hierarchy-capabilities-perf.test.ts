import { describe, expect, it } from 'vitest';
import {
  compileProfile,
  compileTrace,
  createProfileView,
  createTraceView,
  layoutProfile,
  layoutTrace,
  profileFromFolded,
  searchHierarchy,
  summarizeProfile,
  summarizeTrace,
  withHierarchyHighlight,
  type ProfileDocument,
  type TraceDocument,
  type TraceSpan
} from '../../../src/index.js';
import { renderDocumentToSvg } from '../../../src/svg.js';

const measure = (text: string) => text.length * 6.2;

describe('complete trace & multi-phase waterfall capabilities', () => {
  const multiPhaseTrace = (): TraceDocument => ({
    version: 1,
    kind: 'trace',
    title: 'Distributed Query Execution',
    coverage: 'complete',
    options: {
      layout: 'waterfall',
      showCriticalPath: true,
      showSelfTime: true,
      colorBy: 'service',
      minimap: true
    },
    markers: [
      { timeNs: '1000000040', label: 'TTFB', tone: 'info' },
      { timeNs: '1000000180', label: 'SLO 180ns', tone: 'warning' }
    ],
    spans: [
      {
        id: 'root',
        name: 'POST /v1/query',
        service: 'edge-gw',
        kind: 'server',
        status: 'ok',
        startTimeNs: '1000000000',
        endTimeNs: '1000000200'
      },
      {
        id: 'net',
        parentId: 'root',
        name: 'fetch catalog',
        service: 'planner',
        kind: 'client',
        status: 'ok',
        startTimeNs: '1000000015',
        endTimeNs: '1000000075',
        phases: [
          {
            name: 'DNS + Connect',
            startTimeNs: '1000000015',
            endTimeNs: '1000000028',
            kind: 'connect'
          },
          { name: 'TLS', startTimeNs: '1000000028', endTimeNs: '1000000040', kind: 'tls' },
          { name: 'TTFB Wait', startTimeNs: '1000000040', endTimeNs: '1000000062', kind: 'wait' },
          { name: 'Transfer', startTimeNs: '1000000062', endTimeNs: '1000000075', kind: 'receive' }
        ]
      },
      {
        id: 'scan',
        parentId: 'root',
        name: 'scan_parquet',
        service: 'storage',
        kind: 'internal',
        status: 'error',
        statusMessage: 'S3 range read retry timeout',
        startTimeNs: '1000000080',
        endTimeNs: '1000000195',
        attributes: { 's3.bucket': 'scopedb-prod', retries: 3 },
        events: [{ timeNs: '1000000140', name: 's3.timeout', status: 'error' }]
      }
    ]
  });

  it('renders self-time slices, multi-phase sub-segments, unclipped root durations, minimap, and reference markers', () => {
    const compiled = compileTrace(multiPhaseTrace());
    expect(compiled.timings.get('root')!.uncoveredIntervals).toEqual([
      { start: 1000000000n, end: 1000000015n },
      { start: 1000000075n, end: 1000000080n },
      { start: 1000000195n, end: 1000000200n }
    ]);

    const view = createTraceView(compiled);
    expect(view.byId.get('root')!.subSegments).toHaveLength(3);
    expect(view.byId.get('net')!.subSegments).toHaveLength(4);

    const scene = layoutTrace(view, 900, 320, measure, { start: 0, end: 1, scrollOffset: 0 });
    expect(scene.minimap).toBeDefined();
    expect(scene.annotations?.map((a) => a.label)).toEqual(['TTFB', 'SLO 180ns']);

    // Root span reaches 100% of pane width and MUST still show its duration note (`200 ns`) inside its right edge!
    const texts = scene.marks.filter((m) => m.kind === 'text').map((m) => m.text);
    expect(texts).toContain('200 ns');
    expect(texts).toContain('115 ns');

    // Disclosure rect exists on collapsible root row
    expect(scene.interactionByKey.get('trace:root')!.disclosureRect).toBeDefined();

    // Tooltip includes Span kind, error statusMessage, and per-phase durations
    const netRows = scene.interactionByKey.get('trace:net')!.tooltip.rows;
    expect(netRows).toContainEqual({ label: 'Span kind', value: 'client', format: 'code' });
    expect(netRows).toContainEqual({ label: 'Phase · TLS', value: '12 ns', format: 'number' });
    const scanRows = scene.interactionByKey.get('trace:scan')!.tooltip.previewRows!;
    expect(scanRows).toContainEqual({
      label: 'Message',
      value: 'S3 range read retry timeout',
      tone: 'danger'
    });

    // Summary attribution
    const summary = summarizeTrace(compiled);
    expect(summary.spanCount).toBe(3);
    expect(summary.errorCount).toBe(1);
    expect(summary.errorSpanIds).toEqual(['scan']);
    expect(summary.services[0].service).toBe('storage');

    // Standalone SVG parity in Light & Dark themes
    const svgLight = renderDocumentToSvg(multiPhaseTrace(), {
      width: 900,
      height: 320,
      theme: 'light'
    });
    const svgDark = renderDocumentToSvg(multiPhaseTrace(), {
      width: 900,
      height: 320,
      theme: 'dark'
    });
    expect(svgLight).toContain('200 ns');
    expect(svgDark).toContain('TTFB');
  });

  it('supports status and selfTime color modes and auto-shows minimap when zoomed in', () => {
    const baseDoc = multiPhaseTrace();
    const statusView = createTraceView(
      compileTrace({ ...baseDoc, options: { layout: 'lanes', colorBy: 'status' } })
    );
    expect(statusView.byId.get('root')!.color).toContain('--color-chart-semantic-success');
    expect(statusView.byId.get('scan')!.color).toContain('--color-chart-semantic-error');

    const selfView = createTraceView(
      compileTrace({ ...baseDoc, options: { layout: 'lanes', colorBy: 'selfTime' } })
    );
    expect(selfView.byId.get('scan')!.color).toContain('--color-chart-series-5');

    // Auto minimap hidden at [0, 1], shown when zoomed to [0.2, 0.7]
    const unzoomed = layoutTrace(selfView, 800, 260, measure, {
      start: 0,
      end: 1,
      scrollOffset: 0
    });
    expect(unzoomed.minimap).toBeUndefined();
    const zoomed = layoutTrace(selfView, 800, 260, measure, {
      start: 0.2,
      end: 0.7,
      scrollOffset: 0
    });
    expect(zoomed.minimap).toBeDefined();
  });
});

describe('complete flame graph, folded stacks & hotspot capabilities', () => {
  it('imports folded stacks (including differential baselineFolded), aggregates symbols, and highlights peer frames', () => {
    const currentFolded = [
      'main;query::execute;storage::scan_parquet;parquet::decode_page 600',
      'main;query::execute;storage::scan_parquet;parquet::decompress_zstd 300',
      'main;compaction::run;parquet::decode_page 250',
      'main;planner::optimize 150'
    ].join('\n');
    const baselineFolded = [
      'main;query::execute;storage::scan_parquet;parquet::decode_page 300',
      'main;query::execute;storage::scan_parquet;parquet::decompress_zstd 380',
      'main;compaction::run;parquet::decode_page 200',
      'main;planner::optimize 150'
    ].join('\n');

    const doc = profileFromFolded(currentFolded, {
      unit: 'samples',
      title: 'CPU Diff Profile',
      baselineFolded,
      options: { orientation: 'flame', sort: 'heavy' }
    });
    const compiled = compileProfile(doc);
    expect(compiled.totalWeight).toBe(1300n);
    expect(compiled.baselineTotalWeight).toBe(1030n);

    // Cross-stack symbol aggregation for `parquet::decode_page` (600 + 250 = 850 across 2 branches!)
    const decodeSym = compiled.symbols.get('parquet::decode_page')!;
    expect(decodeSym.occurrences).toBe(2);
    expect(decodeSym.selfWeight).toBe(850n);
    expect(decodeSym.totalWeight).toBe(850n);
    expect(decodeSym.baselineTotalWeight).toBe(500n);

    const view = createProfileView(compiled);
    const scene = layoutProfile(view, 960, 300, measure);

    // Peer keys link both `parquet::decode_page` frames across parallel stacks!
    const decodeInteractions = scene.interactions.filter(
      (i) => i.sources[0]?.name === 'parquet::decode_page'
    );
    expect(decodeInteractions).toHaveLength(2);
    expect(decodeInteractions[0].peerKeys).toHaveLength(2);
    expect(
      decodeInteractions[0].tooltip.rows.some(
        (r) => r.label === 'All matching frames' && r.value.includes('2 frames')
      )
    ).toBe(true);

    // Summary hotspots & regressions
    const summary = summarizeProfile(compiled);
    expect(summary.hotspotsBySelf[0].name).toBe('parquet::decode_page');
    expect(summary.topRegressions?.[0].name).toBe('parquet::decode_page');
    expect(summary.topImprovements?.[0].name).toBe('parquet::decompress_zstd');
  });

  it('supports mergeSiblings, Left-Heavy sorting, and package/self color strategies', () => {
    const unmerged: ProfileDocument = {
      version: 1,
      kind: 'profile',
      unit: 'samples',
      options: { mergeSiblings: true, sort: 'heavy', colorBy: 'package' },
      frames: [
        { id: 'r', name: 'root', selfWeight: '0' },
        {
          id: 'c1',
          parentId: 'r',
          name: 'small_task',
          file: 'src/planner/plan.rs',
          selfWeight: '50'
        },
        {
          id: 'c2',
          parentId: 'r',
          name: 'hot_scan',
          file: 'src/storage/scan.rs',
          selfWeight: '300'
        },
        {
          id: 'c3',
          parentId: 'r',
          name: 'hot_scan',
          file: 'src/storage/scan.rs',
          selfWeight: '450'
        },
        {
          id: 'leaf',
          parentId: 'c3',
          name: 'read_block',
          file: 'src/storage/block.rs',
          selfWeight: '200'
        }
      ]
    };
    const compiled = compileProfile(unmerged);
    // c2 and c3 merged into c2 (total 300 + 450 + 200 = 950), sorted left of small_task (50)!
    expect(compiled.document.frames).toHaveLength(4);
    expect(compiled.weights.get('c2')!.total).toBe(950n);
    expect(compiled.weights.get('c2')!.start).toBe(0n);
    expect(compiled.weights.get('c1')!.start).toBe(950n);

    // Same `src/storage` directory shares the same package series slot!
    const view = createProfileView(compiled);
    expect(view.byId.get('c2')!.swatchColor).toBe(view.byId.get('leaf')!.swatchColor);
  });
});

describe('structured search & 20,000-node silky performance benchmarks', () => {
  it('evaluates structured trace & profile filter predicates accurately', () => {
    const compiled = compileTrace({
      version: 1,
      kind: 'trace',
      spans: [
        {
          id: 'root',
          name: 'GET /orders',
          service: 'gateway',
          kind: 'server',
          status: 'ok',
          startTimeNs: '0',
          endTimeNs: '100000000'
        },
        {
          id: 'fast',
          parentId: 'root',
          name: 'cache.get',
          service: 'redis',
          kind: 'client',
          status: 'ok',
          startTimeNs: '10000000',
          endTimeNs: '13000000'
        },
        {
          id: 'slowErr',
          parentId: 'root',
          name: 'SELECT orders',
          service: 'postgres',
          kind: 'client',
          status: 'error',
          startTimeNs: '5000000',
          endTimeNs: '95000000',
          attributes: { 'http.status_code': 504 }
        }
      ]
    });

    expect([...searchHierarchy(compiled, 'status:error').matchedIds]).toEqual(['slowErr']);
    expect([...searchHierarchy(compiled, 'kind:client duration:>10ms').matchedIds]).toEqual([
      'slowErr'
    ]);
    expect([...searchHierarchy(compiled, 'kind:client -status:error').matchedIds]).toEqual([
      'fast'
    ]);
    expect([...searchHierarchy(compiled, 'critical:true is:leaf').matchedIds]).toEqual(['slowErr']);
    expect([...searchHierarchy(compiled, 'attr.http.status_code:504').matchedIds]).toEqual([
      'slowErr'
    ]);
  });

  it('renders, coalesces, and searches 20,000 spans and 20,000 flame frames smoothly within interactive budgets', () => {
    const SPAN_COUNT = 20_000;
    const services = ['edge-gw', 'auth', 'planner', 'catalog', 'storage', 'compactor'];
    const spans: TraceSpan[] = [
      {
        id: 's0',
        name: 'root_query',
        service: 'edge-gw',
        status: 'ok',
        startTimeNs: '0',
        endTimeNs: String(SPAN_COUNT * 1000)
      }
    ];
    for (let i = 1; i < SPAN_COUNT; i++) {
      const depthGroup = i % 20;
      const parentId = depthGroup === 0 ? 's0' : `s${i - 1}`;
      const start = i * 1000;
      const end = start + (20 - depthGroup) * 45 + 100;
      spans.push({
        id: `s${i}`,
        parentId,
        name: `op_${i % 64}`,
        service: services[i % services.length],
        status: i % 500 === 0 ? 'error' : 'ok',
        startTimeNs: String(start),
        endTimeNs: String(end),
        ...(i % 100 === 0 ? { attributes: { shard: i % 16, query: 'scan_block' } } : {})
      });
    }

    const t0 = performance.now();
    const compiledTrace = compileTrace({
      version: 1,
      kind: 'trace',
      options: { layout: 'lanes' },
      spans
    });
    const compileMs = performance.now() - t0;

    const t1 = performance.now();
    const lanesView = createTraceView(compiledTrace);
    const viewMs = performance.now() - t1;

    const t2 = performance.now();
    const zoomedOutScene = layoutTrace(lanesView, 1000, 480, measure, {
      start: 0,
      end: 1,
      scrollOffset: 0
    });
    const layoutOutMs = performance.now() - t2;

    const t3 = performance.now();
    const zoomedInScene = layoutTrace(lanesView, 1000, 480, measure, {
      start: 0.4,
      end: 0.41,
      scrollOffset: 0
    });
    const layoutInMs = performance.now() - t3;

    // Waterfall 20,000-row virtualization check
    const waterfallCompiled = compileTrace({
      version: 1,
      kind: 'trace',
      options: { layout: 'waterfall' },
      spans
    });
    const tWf0 = performance.now();
    const waterfallView = createTraceView(waterfallCompiled);
    const wfScene = layoutTrace(waterfallView, 1000, 480, measure, {
      start: 0,
      end: 1,
      scrollOffset: 24 * 8000
    });
    const waterfallLayoutMs = performance.now() - tWf0;

    // Cold + warm search + O(1) highlight update over 20,000 spans
    const tS0 = performance.now();
    const coldSearch = searchHierarchy(compiledTrace, 'scan_block');
    const coldSearchMs = performance.now() - tS0;

    const tS1 = performance.now();
    const warmSearch = searchHierarchy(compiledTrace, 'status:error service:storage');
    const warmSearchMs = performance.now() - tS1;

    const tH0 = performance.now();
    const highlightedView = withHierarchyHighlight(lanesView, warmSearch.matchedIds);
    const highlightScene = layoutTrace(highlightedView, 1000, 480, measure, {
      start: 0,
      end: 1,
      scrollOffset: 0
    });
    const highlightPaintMs = performance.now() - tH0;

    console.info(
      `[20k spans benchmark] compile=${compileMs.toFixed(1)}ms createView=${viewMs.toFixed(1)}ms ` +
        `layoutOut=${layoutOutMs.toFixed(2)}ms (marks=${zoomedOutScene.marks.length}) ` +
        `layoutIn=${layoutInMs.toFixed(2)}ms wfView+Layout=${waterfallLayoutMs.toFixed(1)}ms ` +
        `coldSearch=${coldSearchMs.toFixed(2)}ms warmSearch=${warmSearchMs.toFixed(2)}ms ` +
        `highlightSwap+Layout=${highlightPaintMs.toFixed(2)}ms`
    );

    // Sub-pixel horizontal coalescing caps zoomed-out marks dramatically below 20,000 while keeping 20,000 logical nodes!
    expect(zoomedOutScene.navigation!.interactions).toHaveLength(SPAN_COUNT);
    expect(zoomedOutScene.marks.length).toBeLessThan(4500);
    expect(zoomedInScene.marks.length).toBeLessThan(1500);
    expect(wfScene.marks.length).toBeLessThan(200);
    expect(coldSearch.matchedCount).toBe(199);
    expect(warmSearch.matchedCount).toBeGreaterThan(0);
    expect(highlightScene.marks.length).toBeLessThan(4500);

    // Strict interactive frame/search latency budgets (generous CI ceiling; actual ~2–12ms)
    expect(layoutOutMs).toBeLessThan(50);
    expect(layoutInMs).toBeLessThan(25);
    expect(warmSearchMs).toBeLessThan(25);
    expect(highlightPaintMs).toBeLessThan(50);
  });
});
