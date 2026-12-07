<script setup lang="ts">
import { useData, useRoute, withBase } from 'vitepress';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ChartDocumentInput } from '../../../src/index.js';
import type { ChartView, InspectionContext } from '../../../src/headless.js';

const { isDark } = useData();
const route = useRoute();

const chartHost = ref<HTMLElement | null>(null);
const ready = ref(false);
const inspected = ref<InspectionContext | null>(null);

let view: ChartView | null = null;
let stopInteractions: (() => void) | null = null;
let disposed = false;

const theme = computed<'light' | 'dark'>(() => (isDark.value ? 'dark' : 'light'));

const requestedPath = computed(() => {
  const path = route.path || '/unknown';
  return path.length > 48 ? `${path.slice(0, 45)}…` : path;
});

const hostStyle = computed<Record<string, string>>(() => ({
  'color-scheme': theme.value,
  '--scope-chart-height': '164px',
  ...(theme.value === 'dark'
    ? {
        '--color-surface': '#1a2029',
        '--color-text-primary': '#eef1f6',
        '--color-text-secondary': '#c2ccd9',
        '--color-text-tertiary': '#a3aec1',
        '--color-border': '#465362',
        '--color-border-light': '#333d4b'
      }
    : {
        '--color-surface': '#ffffff',
        '--color-text-primary': '#11161d',
        '--color-text-secondary': '#4e5b6e',
        '--color-text-tertiary': '#5f6c7e',
        '--color-border': '#dfe5ec',
        '--color-border-light': '#edf0f4'
      })
}));

const start = Date.UTC(2026, 9, 27, 0);
const hour = 3_600_000;

const flatlineDocument: ChartDocumentInput = {
  version: 1,
  title: 'Route lookup',
  description: 'No matching route · 0 rows',
  data: {
    fields: [
      { name: 'time', data_type: 'timestamp' },
      { name: 'matched_rows', data_type: 'number' }
    ],
    rows: [
      [new Date(start + 0 * hour).toISOString(), '0'],
      [new Date(start + 1 * hour).toISOString(), '0'],
      [new Date(start + 2 * hour).toISOString(), '0'],
      [new Date(start + 3 * hour).toISOString(), null],
      [new Date(start + 4 * hour).toISOString(), null],
      [new Date(start + 5 * hour).toISOString(), null],
      [new Date(start + 6 * hour).toISOString(), null],
      [new Date(start + 7 * hour).toISOString(), '0'],
      [new Date(start + 8 * hour).toISOString(), '0'],
      [new Date(start + 9 * hour).toISOString(), '0']
    ]
  },
  spec: {
    visualization: 'line',
    encoding: {
      x: 'time',
      y: ['matched_rows']
    }
  },
  semantics: {
    time: {
      kind: 'points',
      field: 'time',
      gapIntervals: [
        {
          start: start + 2.5 * hour,
          end: start + 6.5 * hour,
          label: '404 · 0 rows'
        }
      ]
    }
  },
  options: {
    presentation: 'sparkline',
    interactive: true,
    colors: {
      matched_rows: 'var(--color-chart-semantic-info-line)'
    }
  }
};

const liveReading = computed(() => {
  const ctx = inspected.value;
  if (ctx?.kind !== 'metric') return null;
  const row = ctx.rows[0] ?? [];
  const time = row[0] !== undefined ? String(row[0]).replace('2026-10-27T', '') : '';
  const value = row[1] === null || row[1] === undefined ? 'null' : `"${row[1]}"`;
  return {
    subject: time || 'matched_rows',
    detail: `matched_rows: ${value} · 0 rows`
  };
});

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

onMounted(async () => {
  if (!chartHost.value) return;
  try {
    const [{ createVisualization }, { enableInteractions }] = await Promise.all([
      import('../../../src/headless.js'),
      import('../../../src/interactions.js')
    ]);
    if (disposed || !chartHost.value) return;
    view = createVisualization(chartHost.value, flatlineDocument, {
      theme: theme.value,
      axes: 'minimal',
      onInspect(_target, context) {
        inspected.value = (context as InspectionContext | null) ?? null;
      }
    });
    stopInteractions = enableInteractions(view);
    ready.value = true;
  } catch {
    // Keep clean fallback card if Canvas is unavailable.
  }
});

onBeforeUnmount(() => {
  disposed = true;
  stopInteractions?.();
  stopInteractions = null;
  view?.dispose();
  view = null;
});
</script>

<template>
  <section class="sv-not-found" aria-labelledby="sv-404-title">
    <div class="sv-not-found__grid-bg" aria-hidden="true" />
    <div class="sv-not-found__inner">
      <div class="sv-not-found__copy">
        <span class="sv-doc-eyebrow">HTTP 404 <span class="sv-doc-eyebrow__sep">/</span> EMPTY SNAPSHOT</span>
        <h1 id="sv-404-title" class="sv-not-found__title">
          No matching route.<br />
          <span class="sv-not-found__accent">0 rows returned.</span>
        </h1>
        <p class="sv-not-found__lede">
          ScopeView keeps missing buckets explicit instead of interpolating a destination. Check the
          URL or jump back into the documentation below.
        </p>

        <div class="sv-not-found__actions">
          <a :href="withBase('/')" class="sv-doc-btn sv-doc-btn--primary">
            Back to Home <span aria-hidden="true">→</span>
          </a>
          <a :href="withBase('/overview.html')" class="sv-doc-btn sv-doc-btn--secondary">
            Read the Guide
          </a>
          <a :href="withBase('/examples.html')" class="sv-doc-btn sv-doc-btn--secondary">
            Live Gallery
          </a>
        </div>
      </div>

      <div class="sv-not-found__panel">
        <div class="sv-not-found__bar">
          <div class="sv-not-found__bar-left">
            <span class="sv-not-found__status">404</span>
            <span class="sv-not-found__route" :title="route.path">{{ requestedPath }}</span>
          </div>
          <span class="sv-not-found__meta">rows.length === 0</span>
        </div>

        <div class="sv-not-found__stage">
          <div ref="chartHost" class="sv-not-found__canvas" :style="hostStyle" />
          <div v-if="!ready" class="sv-not-found__fallback" aria-hidden="true">
            <span>0 rows</span>
          </div>
        </div>

        <div class="sv-not-found__footer">
          <div class="sv-not-found__reading">
            <span
              class="sv-not-found__dot"
              :class="{ 'is-live': liveReading !== null }"
              aria-hidden="true"
            />
            <strong v-if="liveReading" class="sv-not-found__subject">{{ liveReading.subject }}</strong>
            <span class="sv-not-found__detail">
              {{ liveReading ? liveReading.detail : 'No matching route · 0 rows' }}
            </span>
          </div>
          <span class="sv-not-found__hint">Hover or click</span>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.sv-not-found {
  position: relative;
  overflow: hidden;
  padding: clamp(3rem, 2rem + 4vw, 5.5rem) clamp(1.25rem, 1rem + 2vw, 2.5rem);
}

.sv-not-found__grid-bg {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(to right, var(--sv-border) 1px, transparent 1px),
    linear-gradient(to bottom, var(--sv-border) 1px, transparent 1px);
  background-size: 40px 40px;
  opacity: 0.36;
  -webkit-mask-image: radial-gradient(90% 80% at 70% 20%, #000 0%, transparent 72%);
  mask-image: radial-gradient(90% 80% at 70% 20%, #000 0%, transparent 72%);
  pointer-events: none;
}

.sv-not-found__inner {
  position: relative;
  max-width: 1040px;
  margin-inline: auto;
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.05fr);
  gap: clamp(2rem, 1.2rem + 3vw, 3.5rem);
  align-items: center;
}

.sv-not-found__title {
  margin: 1rem 0 0;
  font-size: clamp(2.1rem, 1.5rem + 2.4vw, 3.25rem);
  line-height: 1.08;
  font-weight: 700;
  letter-spacing: -0.03em;
  color: var(--sv-fg-strong);
}

.sv-not-found__accent {
  color: var(--sv-accent);
}

.sv-not-found__lede {
  margin: 1.15rem 0 0;
  max-width: 31rem;
  font-size: 1rem;
  line-height: 1.62;
  color: var(--sv-fg-muted);
}

.sv-not-found__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.7rem;
  margin-top: 1.75rem;
}

.sv-doc-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  height: 2.5rem;
  padding-inline: 1.1rem;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.875rem;
  font-weight: 600;
  letter-spacing: -0.005em;
  text-decoration: none;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
}

.sv-doc-btn--primary {
  background: var(--sv-action-bg);
  color: #ffffff;
}

.sv-doc-btn--primary:hover {
  background: var(--sv-action-bg-hover);
  color: #ffffff;
}

.sv-doc-btn--secondary {
  background: var(--sv-surface);
  color: var(--sv-fg-strong);
  border-color: var(--sv-border-strong);
}

.sv-doc-btn--secondary:hover {
  background: var(--sv-surface-subtle);
  border-color: var(--sv-fg-muted);
}

.sv-not-found__panel {
  min-width: 0;
  border: 1px solid var(--sv-border);
  border-radius: 10px;
  background: var(--sv-surface);
  box-shadow: var(--sv-shadow-sm);
  overflow: hidden;
}

.sv-not-found__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  min-height: 40px;
  padding: 0 14px;
  border-bottom: 1px solid var(--sv-border);
  background: var(--sv-surface-subtle);
  font-family: var(--vp-font-family-mono);
  font-size: 0.75rem;
}

.sv-not-found__bar-left {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
}

.sv-not-found__status {
  flex: none;
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--color-chart-outcome-bad) 35%, transparent);
  background: color-mix(in srgb, var(--color-chart-outcome-bad) 10%, transparent);
  color: var(--color-chart-outcome-bad);
  font-weight: 600;
  font-size: 0.7rem;
}

.sv-not-found__route {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--sv-fg-strong);
}

.sv-not-found__meta {
  flex: none;
  color: var(--sv-fg-subtle);
}

.sv-not-found__stage {
  position: relative;
  min-height: 188px;
  padding: 12px 14px 8px;
  background: var(--sv-surface);
}

.sv-not-found__canvas {
  width: 100%;
  min-height: 164px;
}

.sv-not-found__fallback {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-family: var(--vp-font-family-mono);
  font-size: 0.8rem;
  color: var(--sv-fg-subtle);
}

.sv-not-found__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  height: 36px;
  padding: 0 14px;
  border-top: 1px solid var(--sv-border);
  background: var(--sv-surface-subtle);
  font-family: var(--vp-font-family-mono);
  font-size: 0.74rem;
}

.sv-not-found__reading {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  color: var(--sv-fg-muted);
}

.sv-not-found__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--sv-fg-subtle);
  flex: none;
}

.sv-not-found__dot.is-live {
  background: var(--sv-accent);
}

.sv-not-found__subject {
  flex: none;
  color: var(--sv-fg-strong);
  font-weight: 600;
}

.sv-not-found__detail {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sv-not-found__hint {
  flex: none;
  color: var(--sv-fg-subtle);
}

@media (max-width: 860px) {
  .sv-not-found__inner {
    grid-template-columns: 1fr;
  }
}
</style>
