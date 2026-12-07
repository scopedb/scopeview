import type { ChartInteraction, Position } from '../core/scene.js';
import type { InspectionContext } from '../core/inspection-context.js';
import { InspectionNotifications } from '../core/inspection-notifications.js';
import type { SceneLayout } from '../runtime/types.js';
import { ReadingRuntime } from '../runtime/reading-runtime.js';
import { node } from '../ui/dom.js';
import { hideInspection, positionInspection } from '../ui/inspection-floating.js';
import { renderPreview } from '../ui/inspection-preview.js';
import styles from '../theme/headless.css?inline';
import baseTokens from '../theme/headless-tokens.css?inline';
import {
  defineTheme,
  sameTheme,
  themeMode,
  themeProperties,
  type ChartTheme
} from '../theme/config.js';
import { ViewHost, type ChartView } from './host.js';
import { interactionHosts, type ViewportDriver } from './interactions.js';
export type { ChartTheme, ChartView, ThemeConfig, ThemeMode } from './host.js';
import type { ViewOptions } from './options.js';
export type { ViewOptions } from './options.js';

const tokenListCache = new Map<string, readonly string[]>();
function parseTokenNames(tokens: string): readonly string[] {
  let names = tokenListCache.get(tokens);
  if (!names) {
    const seen = new Set<string>();
    for (const match of tokens.matchAll(/(--[\w-]+)\s*:/g)) seen.add(match[1]);
    names = [...seen];
    tokenListCache.set(tokens, names);
  }
  return names;
}

/** A canvas and transient reading. Application UI stays outside this owned child. */
export class View<Source, Context extends InspectionContext> extends ViewHost implements ChartView {
  readonly canvas = node('div', 'canvas');
  readonly runtime: ReadingRuntime<Source>;
  readonly signal: AbortSignal;
  viewport?: ViewportDriver;
  update: (document: unknown) => void = () => {};
  #tooltip = node('div', 'tooltip');
  #status = node('div', 'status');
  #statusMessage: string | null = null;
  #readingVisible = true;
  #position: Position | null = null;
  #cleanups: (() => void)[] = [];
  #themeInitialized = false;
  #theme: ChartTheme = 'light';
  #host: HTMLElement;
  #tokenNames: readonly string[];
  #applied = new Map<string, string>();
  #notifications = new InspectionNotifications<Source>(() => {
    const session = this.runtime.session;
    return {
      snapshot: this.inspection.snapshot(),
      inspect: {
        target:
          !this.#readingVisible || this.runtime.model?.interactive === false
            ? null
            : session.keyboardInspection
              ? session.active
              : this.#position
                ? session.hovered
                : null,
        series: session.series
      },
      select: { target: session.selected, series: session.selectedSeries }
    };
  });

  constructor(
    host: HTMLElement,
    readonly options: ViewOptions<Source, Context>,
    tokens: string,
    layout: SceneLayout<Source>,
    private readonly inspection: {
      snapshot(): object | null;
      contextFor(target: ChartInteraction<Source> | null, series: string | null): Context | null;
    },
    input: {
      onNavigate?(target: ChartInteraction<Source>): void;
      inputConsumed?(): boolean;
    } = {}
  ) {
    const allTokens = baseTokens + tokens;
    super(host, styles, allTokens, options.theme, true);
    this.#host = host;
    this.#tokenNames = parseTokenNames(allTokens);
    this.theme = options.theme ?? 'light';
    host.append(this.element);
    this.signal = this.events.signal;
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener(
      'change',
      () => {
        if (this.disposed) return;
        const changed = this.#syncTokens();
        if (changed || themeMode(this.#theme) === 'system') this.repaint();
      },
      { signal: this.signal }
    );
    window.matchMedia('(forced-colors: active)').addEventListener(
      'change',
      () => {
        if (this.disposed) return;
        this.#syncTokens();
        this.repaint();
      },
      { signal: this.signal }
    );
    window.addEventListener(
      'resize',
      () => {
        if (this.disposed) return;
        if (this.#syncTokens()) this.repaint();
      },
      { signal: this.signal }
    );
    const decoration = node('div', 'decoration');
    this.#status.hidden = this.#tooltip.hidden = true;
    this.root.append(this.canvas, decoration, this.#status, this.#tooltip);
    this.runtime = new ReadingRuntime(this.canvas, decoration, {
      layout,
      ...input,
      onInspect: (_target, position) => {
        this.#position = position;
        this.#reading();
      },
      onActivate: (target) => {
        if (!target.href) return;
        if (options.onNavigate) {
          options.onNavigate(target.href, target, this.inspection.contextFor(target, null));
          return;
        }
        if (target.href.startsWith('/')) window.location.assign(target.href);
        else window.open(target.href, '_blank', 'noopener,noreferrer');
      },
      onRender: () => {
        if (this.element.dataset.state === 'error') this.#showStatus(this.#statusMessage);
        if (this.element.dataset.state !== 'ready') this.element.dataset.state = 'ready';
        this.#reading();
      },
      onError: (error) => {
        this.#reading();
        this.#showStatus('Unable to render chart.');
        this.element.dataset.state = 'error';
        options.onError?.(error);
      }
    });
    this.repaint = () => this.runtime.refresh('paint');
    interactionHosts.set(this, {
      select: (enabled) => {
        if (this.disposed) return;
        this.runtime.selectable = enabled;
        if (!enabled) this.clearInspection();
      },
      cleanup: (callback) => this.cleanup(callback)
    });
    const dismiss = (event: Event) => {
      if (event.composedPath().includes(this.element)) return;
      this.clearInspection();
    };
    document.addEventListener('pointerdown', dismiss, { signal: this.signal });
    document.addEventListener('focusin', dismiss, { signal: this.signal });
    window.addEventListener(
      'scroll',
      () => {
        if (this.runtime.session.keyboardInspection) this.#reading();
        else if (this.#readingVisible && (this.#position !== null || !this.#tooltip.hidden))
          this.hideReading();
      },
      { capture: true, passive: true, signal: this.signal }
    );
  }
  #reading() {
    if (this.disposed) return;
    this.#readingVisible = true;
    const batch = this.#notifications.capture();
    const { target, series } = batch.state.inspect;
    if (!target || this.options.tooltip === false) {
      hideInspection(this.#tooltip);
    } else {
      renderPreview(this.#tooltip, target, series);
      const bounds = this.canvas.getBoundingClientRect();
      const anchor = this.#position ?? this.runtime.anchor(target);
      if (anchor)
        positionInspection(this.#tooltip, {
          x: bounds.left + anchor.x,
          y: bounds.top + anchor.y
        });
      else hideInspection(this.#tooltip);
    }
    this.#report(batch);
  }
  #report(batch: ReturnType<InspectionNotifications<Source>['capture']>) {
    batch.emit('select', (value) =>
      this.options.onSelect?.(value.target, this.inspection.contextFor(value.target, value.series))
    );
    batch.emit('inspect', (value) =>
      this.options.onInspect?.(value.target, this.inspection.contextFor(value.target, value.series))
    );
  }
  hideReading() {
    this.#readingVisible = false;
    this.#position = null;
    this.#notifications.invalidate('inspect');
    hideInspection(this.#tooltip);
    this.#report(this.#notifications.capture());
  }
  clearInspection() {
    this.#notifications.invalidate();
    this.runtime.session.clearInspection();
    this.runtime.focus(null);
    this.#position = null;
    this.#reading();
  }
  status(message: string | null) {
    this.#statusMessage = message;
    this.#showStatus(message);
  }
  #showStatus(message: string | null) {
    this.#status.textContent = message ?? '';
    this.#status.hidden = message === null;
    this.#status.setAttribute('role', 'status');
    if (message) this.hideReading();
  }
  changed() {
    this.assertActive();
    this.#notifications.invalidate();
    this.hideReading();
    this.runtime.session.inspect(null);
    this.runtime.refresh();
  }
  cleanup(callback: () => void) {
    this.#cleanups.push(callback);
  }
  override get theme(): ChartTheme {
    return this.#theme;
  }
  override set theme(value: ChartTheme) {
    const next = defineTheme(value);
    if (this.#themeInitialized && sameTheme(this.#theme, next)) return;
    this.#themeInitialized = true;
    this.#theme = next;
    const mode = themeMode(this.#theme);
    this.element.style.colorScheme = mode === 'system' ? 'light dark' : mode;
    this.element.dataset.theme = mode;
    this.refresh();
  }
  #syncTokens(): boolean {
    const computed = getComputedStyle(this.#host);
    const ownSize = typeof this.#theme !== 'string' && this.#theme.fontSize !== undefined;
    const next = new Map<string, string>();
    for (let i = 0; i < this.#tokenNames.length; i++) {
      const name = this.#tokenNames[i];
      if (ownSize && name.includes('font-size')) continue;
      const value = computed.getPropertyValue(name);
      if (value) next.set(name, value);
    }
    const overrides = themeProperties(this.#theme);
    for (const [name, value] of Object.entries(overrides)) next.set(name, value);
    let changed = next.size !== this.#applied.size;
    for (const name of this.#applied.keys()) {
      if (!next.has(name)) {
        this.element.style.removeProperty(name);
        changed = true;
      }
    }
    for (const [name, value] of next) {
      if (this.#applied.get(name) !== value) {
        this.element.style.setProperty(name, value);
        changed = true;
      }
    }
    this.#applied = next;
    return changed;
  }
  override refresh() {
    if (this.disposed) return;
    this.#syncTokens();
    this.repaint();
  }
  dispose() {
    if (this.disposed) return;
    this.#notifications.dispose();
    this.disposed = true;
    this.#applied.clear();
    this.hideReading();
    for (const cleanup of this.#cleanups) cleanup();
    this.runtime.dispose();
    interactionHosts.delete(this);
    super.dispose();
  }
}
