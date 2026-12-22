import { test, expect } from '@playwright/test';
import scatter from '../../examples/documents/scatter.json' with { type: 'json' };
import type { ScopeChartElement } from '../../src/element.js';
import type { ChartInteraction } from '../../src/index.js';

for (const entry of ['chart-scatter', 'headless', 'report', 'component']) {
  for (const keyed of [false, true])
    test(`${entry} reconciles ${keyed ? 'identified' : 'snapshot-local'} scatter points`, async ({
      page
    }) => {
      await page.goto('/tests/browser/fixtures/blank.html');
      const result = await page.evaluate(
        async ({ entry, keyed, doc }) => {
          const host = document.createElement('div');
          host.style.cssText = 'width:640px;height:300px';
          document.body.append(host);
          const log: (string[] | null)[] = [];
          const settled = () =>
            new Promise<void>((done) =>
              requestAnimationFrame(() => requestAnimationFrame(() => done()))
            );
          const scatterId = keyed ? 'service' : undefined;
          const record = (row?: string[]) => log.push(row ?? null);
          let update: (doc: unknown) => unknown;
          let dispose: () => void;
          if (entry === 'component') {
            const register = '/src/register.ts';
            await import(register);
            const chart = document.createElement('scope-chart') as ScopeChartElement;
            chart.style.cssText = host.style.cssText;
            chart.addEventListener('scope-select', (e) =>
              record((e as CustomEvent).detail.context?.rows[0])
            );
            host.append(chart);
            update = (next) =>
              new Promise((resolve) => {
                chart.addEventListener('scope-ready', resolve, { once: true });
                chart.updateDocument(next, { scatterId, preserveViewState: true });
              });
            await update(doc);
            dispose = () => chart.remove();
          } else {
            const api = await import(`/src/${entry}.ts`);
            const create = api.createReport ?? api.createVisualization ?? api.createChart;
            const view = await create(host, doc, {
              scatterId,
              onSelect: (item: ChartInteraction | null) =>
                record(item?.sources[0] as string[] | undefined)
            });
            const interactions = '/src/interactions.ts';
            (await import(interactions)).enableInteractions(view);
            update = (next) => view.update(next);
            dispose = () => view.dispose();
          }
          await document.fonts.ready;
          await settled();
          const input = host.firstElementChild!.shadowRoot!.querySelector<HTMLElement>(
            entry === 'component' ? '.viewport' : '.canvas'
          )!;
          for (const key of ['Home', 'Enter'])
            input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
          host.style.width = '580px';
          await settled();
          const before = log.splice(0);
          let rejected = false;
          if (keyed) {
            const duplicate = structuredClone(doc);
            duplicate.data.rows[1][2] = 'api';
            try {
              await update(duplicate);
            } catch {
              rejected = true;
            }
            await settled();
          }
          const invalid = log.splice(0);
          const next = structuredClone(doc);
          next.data.rows.reverse();
          next.data.rows[2][1] = '777';
          await update(next);
          await settled();
          const after = log.splice(0);
          next.data.rows.pop();
          await update(next);
          await settled();
          const removed = log.splice(0);
          dispose();
          return { before, after, rejected, invalid, removed };
        },
        { entry, keyed, doc: scatter }
      );
      expect(result.before).toEqual([['12.5', '120', 'api']]);
      expect(result.rejected).toBe(keyed);
      expect(result.invalid).toEqual([]);
      expect(result.after).toEqual([keyed ? ['12.5', '777', 'api'] : null]);
      expect(result.removed).toEqual(keyed ? [null] : []);
    });
}
