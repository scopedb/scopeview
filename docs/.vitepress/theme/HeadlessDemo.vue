<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useData } from 'vitepress';
import { demoDocument, demoScalarValues, families, type DemoFamily } from './demo-data.js';
import type { ChartView, InspectionContext } from '../../../src/headless.js';
import DemoFamilies from './DemoFamilies.vue';
import './chart-demo.css';

const host = ref<HTMLElement>();
const family = ref<DemoFamily>('line');
const failure = ref('');
const ready = ref(false);
const inspected = ref<InspectionContext | null>(null);
const description = computed(
  () => families.find((item) => item.value === family.value)!.description
);
const jsonDownloadHref = computed(() => {
  const payload =
    family.value === 'value'
      ? JSON.stringify(demoScalarValues(), null, 2)
      : JSON.stringify(demoDocument(family.value), null, 2);
  return `data:application/json;charset=utf-8,${encodeURIComponent(`${payload}\n`)}`;
});
const { isDark } = useData();
let chart: ChartView | undefined;
let create: typeof import('../../../src/headless.js').createVisualization | undefined;
let createScalarFn: typeof import('../../../src/scalar.js').createScalar | undefined;
let disposed = false;

const readingText = computed(() => {
  const ctx = inspected.value;
  if (!ctx) return null;
  if (ctx.kind === 'trace') {
    return { subject: ctx.span.name, detail: `${ctx.durationNs} ns` };
  }
  if (ctx.kind === 'profile') {
    return { subject: ctx.frame.name, detail: `self "${ctx.frame.selfWeight}" ${ctx.unit}` };
  }
  const row = ctx.rows[0] ?? [];
  const head =
    row[0] !== undefined && row[0] !== null ? String(row[0]).replace('2026-10-02T', '') : ctx.key;
  const rest = row
    .slice(1)
    .map((cell) => (cell === null ? 'null' : String(cell)))
    .join(' · ');
  return { subject: head, detail: rest };
});

function mount() {
  if (!host.value || !create || !createScalarFn || disposed) return;
  chart?.dispose();
  inspected.value = null;
  const theme = isDark.value ? 'dark' : 'light';
  chart =
    family.value === 'value'
      ? createScalarFn(host.value, demoScalarValues(), { theme })
      : create(host.value, demoDocument(family.value), {
          theme,
          onInspect(_target, context) {
            inspected.value = (context as InspectionContext | null) ?? null;
          }
        });
}
onMounted(async () => {
  try {
    const [headlessMod, scalarMod] = await Promise.all([
      import('../../../src/headless.js'),
      import('../../../src/scalar.js')
    ]);
    create = headlessMod.createVisualization;
    createScalarFn = scalarMod.createScalar;
    mount();
    if (!disposed) ready.value = true;
  } catch {
    if (!disposed) failure.value = 'The chart could not load.';
  }
});
watch(family, mount);
watch(isDark, () => {
  if (chart) chart.theme = isDark.value ? 'dark' : 'light';
});
onBeforeUnmount(() => {
  disposed = true;
  chart?.dispose();
});
</script>

<template>
  <section class="chart-demo headless-demo" aria-label="Interactive headless chart example">
    <div class="demo-workbench">
      <div class="demo-toolbar">
        <DemoFamilies v-model="family" :items="families" />
        <a
          :href="jsonDownloadHref"
          :download="`${family}.json`"
          class="demo-json-link"
          :title="`Download ${family}.json`"
        >
          .json ↓
        </a>
      </div>
      <div class="headless-demo-stage" :aria-busy="!ready && !failure">
        <div ref="host" class="demo-chart" style="--scope-chart-height: 276px"></div>
        <p v-if="!ready" class="headless-demo-status" role="status">{{ failure || 'Loading interactive chart…' }}</p>
      </div>
      <div class="demo-reading-bar" role="status" aria-live="polite">
        <div class="demo-reading-value" :title="readingText?.detail || description">
          <span
            class="demo-reading-dot"
            :class="{ 'is-live': readingText !== null }"
            aria-hidden="true"
          />
          <strong v-if="readingText" class="demo-reading-subject">{{ readingText.subject }}</strong>
          <span class="demo-reading-detail">{{ readingText ? readingText.detail : description }}</span>
        </div>
        <span class="demo-reading-hint">Hover or click</span>
      </div>
    </div>
  </section>
</template>
