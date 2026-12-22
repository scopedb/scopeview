<script setup lang="ts">
import { useData, withBase } from 'vitepress';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { bind, parseViewSpec } from '../../../src/index.js';
import { mount, type MountedView } from '../../../src/browser.js';
import type { ThemeConfig } from '../../../src/theme.js';
import { investigation } from '../../../examples/investigation.js';
import { renderViewToSvg } from '../../../src/svg.js';
import example from '../../../examples/investigation.ts?raw';
import './playground.css';

const { isDark } = useData();
const host = ref<HTMLElement>();
const final = ref(false);
const chart = ref<'line' | 'bar'>('line');
const mode = ref<'auto' | 'light' | 'dark'>('auto');
const brand = ref(false);
const selected = ref<number>();
const error = ref('');
const copied = ref('');
const file = ref<'main.ts' | 'ViewSpec' | 'Reading'>('main.ts');
let ui: MountedView | undefined;
const rejected = ref('');
function testSource() {
  const candidate = JSON.parse(JSON.stringify(sample.value.spec));
  candidate.root.children[0].source = 'private';
  try {
    bind(parseViewSpec(candidate), { requests: sample.value.requests });
  } catch (cause) {
    rejected.value = String(cause);
  }
}
const sample = computed(() => investigation(final.value, chart.value));
const dark = computed(() => (mode.value === 'auto' ? isDark.value : mode.value === 'dark'));
const theme = computed<ThemeConfig>(() => ({
  mode: dark.value ? 'dark' : 'light',
  ...(brand.value
    ? {
        palette: [dark.value ? '#50d5b4' : '#00755e'],
        colors: { accent: dark.value ? '#ffba72' : '#914000' }
      }
    : {})
}));
const reading = computed(() =>
  selected.value === undefined ? null : sample.value.view.readTime('events', selected.value)
);
const source = computed(() => {
  if (file.value === 'Reading') return JSON.stringify(reading.value, null, 2);
  if (file.value === 'ViewSpec') return JSON.stringify(sample.value.spec, null, 2);
  return `import { mount } from '@scopedb/scopeview/browser';
import { renderViewToSvg } from '@scopedb/scopeview/svg';
${example.replace('../src/index.js', '@scopedb/scopeview')}
const { view } = investigation(${final.value}, '${chart.value}');
const theme = ${JSON.stringify(theme.value, null, 2)} as const;
const host = document.body.appendChild(document.createElement('div'));
const ui = mount(host, view, { theme, onSelect: console.log });
const svg = renderViewToSvg(ui.current, { width: 960, height: 300, theme: ui.theme });
console.log(svg);
// Call ui.dispose() when removing the host.
`;
});

function fail(cause: unknown) {
  error.value = cause instanceof Error ? cause.message : String(cause);
}
onMounted(() => {
  try {
    if (host.value)
      ui = mount(host.value, sample.value.view, {
        theme: theme.value,
        onSelect: (r) => {
          selected.value = r?.interval?.start;
        }
      });
  } catch (cause) {
    fail(cause);
  }
});
onBeforeUnmount(() => {
  ui?.dispose();
});
watch(sample, async (next) => {
  try {
    await ui?.update(next.view);
  } catch (cause) {
    fail(cause);
  }
});
watch(theme, (value) => {
  if (ui) ui.theme = value;
});
watch(source, () => {
  rejected.value = '';
  copied.value = '';
});
async function copy() {
  try {
    await navigator.clipboard.writeText(source.value);
    copied.value = 'Copied';
  } catch {
    copied.value = 'Select the text below to copy it.';
  }
}
function download() {
  try {
    if (!ui) return;
    const svg = renderViewToSvg(ui.current, { width: 960, height: 300, theme: ui.theme });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    link.download = 'checkout.svg';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } catch (cause) {
    fail(cause);
  }
}
</script>

<template>
  <div class="sv-lab" @keydown.esc="ui?.clearSelection()">
    <div class="lab-path">ScopeView / Composed views · Preview</div>
    <h1>Did checkout traffic drop?</h1>
    <p>Select <strong>13:00 UTC</strong> in the table, then load the final counts. Compare it with the zero at 10:00.</p>
    <section aria-label="View playground">
      <div class="lab-tools">
        <label>Chart <select v-model="chart"><option value="line">Line</option><option value="bar">Bar</option></select></label>
        <label>Theme <select v-model="mode"><option value="auto">Match site</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
        <label><input v-model="brand" type="checkbox"> Teal series · amber focus</label>
        <button class="lab-end" @click="download">Download SVG ↓</button>
      </div>
      <div class="lab-sheet" :class="{night:dark}">
        <header><h2>Requests per hour</h2><span>4 May 2026 · Synthetic · {{ final ? 'r2' : 'r1' }}</span></header>
        <div ref="host" class="lab-host"></div>
      </div>
      <div class="lab-tools lab-reading">
        <output aria-live="polite">
          <template v-if="reading && 'rows' in reading">{{ reading.rows[0][0]?.slice(11,16) }} UTC · <strong>{{ reading.rows[0][1] }} requests</strong> · {{ reading.status === 'partial' ? 'Partial hour' : 'Complete hour' }}</template>
          <template v-else>Choose a time in the table or plot. Press Esc to clear.</template>
        </output>
        <button v-if="reading" @click="ui?.clearSelection()">Clear selection</button>
        <button class="lab-end primary" @click="final = !final">{{ final ? 'Restore partial counts' : 'Load final counts' }}</button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
    </section>
    <div class="lab-notes">
      <p>{{ final ? '13:00 closed at 295 requests. The earlier 91 covered only part of that hour.' : 'The last bucket is still open. Its 91 requests are a partial count.' }} The SVG includes all six rows and the current colors, without the interactive selection.</p>
      <a :href="withBase('/composition.html')">Build this view →</a>
    </div>
    <h2>Use this example</h2>
    <p>Save <strong>main.ts</strong> in a Vite TypeScript project with the <a :href="withBase('/composition.html#install-the-preview')">preview package</a>. The code follows the controls above.</p>
    <section aria-label="Example source">
      <div class="lab-tools">
        <button v-for="tab in (['main.ts','ViewSpec','Reading'] as const)" :key="tab" :aria-pressed="file === tab" @click="file = tab">{{ tab }}</button>
        <span role="status">{{ copied }}</span>
        <button class="lab-end" @click="copy">Copy {{ file }}</button>
      </div>
      <template v-if="file === 'ViewSpec'">
        <p>Only the host can supply the requests snapshot. <a :href="withBase('/agents.html')">Agent handoff →</a></p>
        <div class="lab-tools">
          <button @click="testSource">Test invalid source</button>
          <span role="status">{{ rejected ? `Rejected “private”. ${rejected} The displayed view is unchanged.` : 'Try binding a copy with source “private”.' }}</span>
        </div>
      </template>
      <p v-if="file==='Reading'">{{reading ? 'The table reading for the selected hour, with original strings.' : 'Choose a time above to see its table reading.'}}</p>
      <pre :key="file" tabindex="0" :aria-label="file"><code>{{ source }}</code></pre>
    </section>
  </div>
</template>
