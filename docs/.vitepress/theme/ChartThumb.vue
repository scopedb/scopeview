<script setup lang="ts">
import { useData } from 'vitepress';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ChartDocumentInput } from '../../../src/index.js';
import type { ProfileDocument } from '../../../src/families/profile.js';
import type { TraceDocument } from '../../../src/families/trace.js';
import type { ChartView, ScalarValue } from '../../../src/headless.js';
import type { DemoFamily } from './demo-data.js';

const props = defineProps<{ family: DemoFamily }>();
const { isDark } = useData();

const host = ref<HTMLElement | null>(null);
const ready = ref(false);
let view: ChartView | null = null;
let disposed = false;

const theme = computed<'light' | 'dark'>(() => (isDark.value ? 'dark' : 'light'));
const isScalar = computed(() => props.family === 'value');

const thumbHostStyle = computed<Record<string, string>>(() => ({
  'color-scheme': theme.value,
  '--scope-chart-height': '46px',
  ...(isScalar.value
    ? {
        '--scope-chart-font-scale': '0.44',
        '--scope-chart-space-inline': '2px',
        '--scope-chart-space-micro': '1px',
        '--scope-chart-space-small': '2px',
        '--scope-chart-space-section': '0px'
      }
    : {})
}));

const thumbScalarValues: ScalarValue[] = [
  {
    value: '83920',
    display: { divisor: '1000', unit: 'K', decimals: 1 },
    delta: {
      value: '0.124',
      format: 'percent',
      polarity: 'higher-is-better'
    },
    sparkline: {
      values: ['64', '70', '68', '76', '80', '84'],
      endpointDot: true
    }
  }
];

function thumbDocument(
  family: Exclude<DemoFamily, 'value'>
): ChartDocumentInput | TraceDocument | ProfileDocument {
  if (family === 'trace') {
    const t0 = 1803600000000000000n;
    const ns = (d: bigint) => (t0 + d).toString();
    return {
      version: 1,
      kind: 'trace',
      coverage: 'complete',
      options: { interactive: false },
      spans: [
        { id: 'r', name: 'root', service: 'query', startTimeNs: ns(0n), endTimeNs: ns(100n) },
        {
          id: 'a',
          parentId: 'r',
          name: 'scan A',
          service: 'storage',
          startTimeNs: ns(8n),
          endTimeNs: ns(64n)
        },
        {
          id: 'b',
          parentId: 'r',
          name: 'scan B',
          service: 'storage',
          startTimeNs: ns(24n),
          endTimeNs: ns(86n)
        },
        {
          id: 'e',
          parentId: 'b',
          name: 'retry',
          service: 'storage',
          status: 'error',
          startTimeNs: ns(42n),
          endTimeNs: ns(60n)
        }
      ]
    };
  }

  if (family === 'profile') {
    return {
      version: 1,
      kind: 'profile',
      unit: 'samples',
      options: { interactive: false },
      frames: [
        { id: 'r', name: 'executeQuery', selfWeight: '8' },
        { id: 's', parentId: 'r', name: 'scanSegments', selfWeight: '12' },
        { id: 'd', parentId: 's', name: 'decodeBatch', selfWeight: '38' },
        { id: 'f', parentId: 's', name: 'evalFilter', selfWeight: '22' },
        { id: 'm', parentId: 'r', name: 'mergeResults', selfWeight: '20' }
      ]
    };
  }

  if (family === 'line' || family === 'area') {
    const start = Date.UTC(2026, 9, 2);
    const hour = 3_600_000;
    const q = [22, 26, 29, 27, 34, null, 38, 44, 41, 49, 53];
    const ing = [12, 15, 17, 16, 20, null, 22, 25, 24, 29, 31];
    return {
      version: 1,
      data: {
        fields: [
          { name: 't', data_type: 'timestamp' },
          { name: 'query', data_type: 'number' },
          { name: 'ingest', data_type: 'number' }
        ],
        rows: q.map((val, idx) => {
          const ts = new Date(start + idx * hour).toISOString();
          return [
            ts,
            val === null ? null : String(val),
            ing[idx] === null ? null : String(ing[idx])
          ];
        })
      },
      spec: { visualization: family, encoding: { x: 't', y: ['query', 'ingest'] } },
      semantics: {
        time: {
          kind: 'points',
          field: 't',
          gapIntervals: [{ start: start + 5 * hour, end: start + 6 * hour }]
        }
      },
      options: {
        presentation: 'sparkline',
        interactive: false,
        labels: 'none',
        ...(family === 'area' ? { stack: true } : {})
      }
    };
  }

  if (family === 'bar') {
    return {
      version: 1,
      data: {
        fields: [
          { name: 'k', data_type: 'string' },
          { name: 'v', data_type: 'number' }
        ],
        rows: [
          ['Q', '44'],
          ['I', '28'],
          ['G', '19'],
          ['S', '34'],
          ['A', '12']
        ]
      },
      spec: { visualization: 'bar', encoding: { x: 'k', y: ['v'] } },
      options: { presentation: 'sparkline', interactive: false, labels: 'none' }
    };
  }

  if (family === 'scatter') {
    return {
      version: 1,
      data: {
        fields: [
          { name: 'x', data_type: 'number' },
          { name: 'y', data_type: 'number' },
          { name: 'g', data_type: 'string' }
        ],
        rows: [
          ['12', '18', 'Query'],
          ['24', '30', 'Ingest'],
          ['31', '26', 'Gateway'],
          ['42', '48', 'Query'],
          ['51', '42', 'Ingest'],
          ['60', '56', 'Gateway'],
          ['68', '64', 'Query'],
          ['78', '58', 'Ingest'],
          ['86', '78', 'Gateway'],
          ['92', '84', 'Query']
        ]
      },
      spec: { visualization: 'scatter', encoding: { x: 'x', y: 'y', color: 'g' } },
      options: { presentation: 'sparkline', interactive: false, labels: 'none' }
    };
  }

  if (family === 'heatmap') {
    return {
      version: 1,
      data: {
        fields: [
          { name: 'x', data_type: 'string' },
          { name: 'y', data_type: 'string' },
          { name: 'v', data_type: 'number' },
          { name: 'n', data_type: 'number' }
        ],
        rows: [
          ['c1', 'r1', '68', '120'],
          ['c2', 'r1', '58', '110'],
          ['c3', 'r1', '49', '90'],
          ['c4', 'r1', '36', '16'],
          ['c1', 'r2', '62', '100'],
          ['c2', 'r2', '50', '95'],
          ['c3', 'r2', '41', '80'],
          ['c4', 'r2', null, '0'],
          ['c1', 'r3', '54', '85'],
          ['c2', 'r3', '44', '70'],
          ['c3', 'r3', '33', '65']
        ]
      },
      spec: {
        visualization: 'heatmap',
        encoding: { x: 'x', y: 'y', value: 'v', sampleSize: 'n' }
      },
      options: {
        presentation: 'sparkline',
        interactive: false,
        labels: 'none',
        colorScale: 'diverging',
        midpoint: 50,
        lowSampleThreshold: 30
      }
    };
  }

  const distributionRows: [string, string][] = [
    ['Query', '44'],
    ['Ingest', '24'],
    ['Gateway', '16'],
    ['Storage', '10']
  ];
  const viz = family === 'donut' ? 'pie' : family === 'ranked' ? 'top-list' : 'treemap';
  return {
    version: 1,
    data: {
      fields: [
        { name: 'k', data_type: 'string' },
        { name: 'v', data_type: 'number' }
      ],
      rows: distributionRows
    },
    spec: { visualization: viz, encoding: { category: 'k', value: 'v' } },
    options: { presentation: 'sparkline', interactive: false, labels: 'none' }
  };
}

async function mountThumb() {
  if (!host.value || disposed) return;
  try {
    if (props.family === 'value') {
      const { createScalar } = await import('../../../src/scalar.js');
      if (disposed || !host.value) return;
      view = createScalar(host.value, structuredClone(thumbScalarValues), {
        theme: theme.value
      });
    } else {
      const { createVisualization } = await import('../../../src/headless.js');
      if (disposed || !host.value) return;
      view = createVisualization(host.value, thumbDocument(props.family), {
        theme: theme.value,
        axes: 'none',
        tooltip: false
      });
    }
    if (!disposed) ready.value = true;
  } catch {
    // Keep silent fixed-size placeholder if Canvas is unavailable during SSR/headless fallback.
  }
}

watch(
  theme,
  (nextTheme) => {
    if (view) {
      view.theme = nextTheme;
      view.refresh();
    }
  },
  { flush: 'post' }
);

onMounted(() => {
  void mountThumb();
});

onBeforeUnmount(() => {
  disposed = true;
  view?.dispose();
  view = null;
});
</script>

<template>
  <span
    class="sv-chart-thumb"
    :class="{ 'is-scalar': isScalar, 'is-ready': ready }"
    :data-family="family"
    aria-hidden="true"
  >
    <span ref="host" class="sv-chart-thumb__host" :style="thumbHostStyle" />
  </span>
</template>

<style scoped>
.sv-chart-thumb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 112px;
  height: 46px;
  border: 1px solid var(--sv-border);
  border-radius: 6px;
  background: var(--sv-surface);
  overflow: hidden;
  vertical-align: middle;
  flex: none;
  pointer-events: none;
}

.sv-chart-thumb__host {
  display: block;
  width: 100%;
  height: 100%;
}

.sv-chart-thumb.is-scalar {
  padding: 4px 8px;
  align-items: center;
  justify-content: flex-start;
}

.sv-chart-thumb.is-scalar .sv-chart-thumb__host {
  height: auto;
  line-height: 1;
}
</style>
