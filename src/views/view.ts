import { ABSENCE_ERROR, ABSENCE_LOADING } from '../data/absence.js';
import type { ChartInteraction, Position } from '../core/scene.js';
import type { InspectionContext } from '../core/inspection-context.js';
import { InspectionNotifications } from '../core/inspection-notifications.js';
import type { SceneLayout } from '../runtime/types.js';
import { ReadingRuntime } from '../runtime/reading-runtime.js';
import { node } from '../ui/dom.js';
import { hideInspection, positionInspection } from '../ui/inspection-floating.js';
import { renderPreview } from '../ui/inspection-preview.js';
import styles from '../theme/headless.css?inline';
import tooltipStyles from '../theme/tooltip.css?inline';
import baseTokens from '../theme/headless-tokens.css?inline';
import {
  defineTheme,
  sameTheme,
  themeMode,
  themeProperties,
  type ChartTheme
} from '../theme/config.js';
import { ViewHost, type ChartView as HostView } from './host.js';
import { interactionHosts, type ViewportDriver } from './interactions.js';
export type { ChartTheme, ThemeConfig, ThemeMode } from './host.js';
export interface ViewUpdateOptions {
  /** Keep hidden series that still exist in the replacement snapshot. */
  preserveViewState?: boolean;
}
export interface ChartView extends HostView {
  /** Invalid input throws before replacing the current view. */
  update(document: unknown, options?: ViewUpdateOptions): void;
}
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
  #loading = false;
  #refreshing = false;
  #error: string | null = null;
  #renderError: string | null = null;
  #rendered = false;
  #readingVisible = true;
  #position: Position | null = null;
  #cleanups: (() => void)[] = [];
  #themeInitialized = false;
  #theme: ChartTheme = 'light';
  #host: HTMLElement;
  #tokenNames: readonly string[];
  #applied = new Map<string, string>();
  #watchers = new Set<(target: ChartInteraction<Source> | null) => void>();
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
    super(host, tooltipStyles + styles, allTokens, options.theme, true);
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
    this.#loading = options.loading === true;
    this.#refreshing = options.refreshing === true;
    this.#error = options.error ? options.error : null;
    this.root.append(this.canvas, decoration, this.#status, this.#tooltip);
    this.#syncState();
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
        this.#rendered = true;
        this.#renderError = null;
        this.#syncState();
        this.#reading();
      },
      onError: (error) => {
        this.#renderError = error instanceof Error && error.message ? error.message : ABSENCE_ERROR;
        this.#syncState();
        this.#reading();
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
      cleanup: (callback) => this.cleanup(callback),
      canvas: this.canvas,
      scene: () => this.runtime.model,
      flush: () => this.runtime.paint(),
      watch: (listener) => {
        this.#watchers.add(listener);
        return () => this.#watchers.delete(listener);
      },
      paint: (overlay) => {
        Object.assign(this.runtime.overlay, overlay);
        this.repaint();
      },
      quiet: () => this.hideReading(),
      hidden: (names) => {
        // Relayout reconciles selection: targets and series readings of hidden series disappear.
        if (names && !this.disposed) {
          this.runtime.session.setHidden(names);
          this.changed();
        }
        return this.runtime.session.hidden;
      }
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
    for (const watch of this.#watchers) watch(target);
    if (!target || this.options.tooltip === false) {
      hideInspection(this.#tooltip);
    } else {
      renderPreview(this.#tooltip, target, series);
      const bounds = this.canvas.getBoundingClientRect();
      const anchor = this.#position ?? this.runtime.anchor(target);
      const model = this.runtime.model;
      const cellRect =
        model?.emphasis === 'matrix' ? model.interactionByKey.get(target.key)?.hitRect : undefined;
      const avoid = cellRect
        ? {
            x: bounds.left + cellRect.x,
            y: bounds.top + cellRect.y,
            width: cellRect.width,
            height: cellRect.height
          }
        : undefined;
      if (anchor)
        positionInspection(
          this.#tooltip,
          {
            x: bounds.left + anchor.x,
            y: bounds.top + anchor.y
          },
          avoid
        );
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
    for (const watch of this.#watchers) watch(null);
    this.#report(this.#notifications.capture());
  }
  clearInspection() {
    this.#notifications.invalidate();
    this.runtime.session.clearInspection();
    this.runtime.focus(null);
    this.#position = null;
    this.#reading();
  }
  get loading(): boolean {
    return this.#loading;
  }
  set loading(value: boolean) {
    const next = Boolean(value);
    if (this.#loading === next) return;
    this.#loading = next;
    this.#syncState();
  }
  get refreshing(): boolean {
    return this.#refreshing;
  }
  set refreshing(value: boolean) {
    const next = Boolean(value);
    if (this.#refreshing === next) return;
    this.#refreshing = next;
    this.#syncState();
  }
  get error(): string | null {
    return this.#error ?? this.#renderError;
  }
  set error(value: string | null) {
    const next = value ? String(value) : null;
    if (this.#error === next && (next !== null || !this.#renderError)) return;
    this.#error = next;
    if (!next) this.#renderError = null;
    this.#syncState();
  }
  status(message: string | null) {
    this.#statusMessage = message;
    this.#syncState();
  }
  #syncState() {
    const err = this.#error ?? this.#renderError;
    const refreshing = this.#refreshing && !err && !this.#loading;
    const state = err ? 'error' : this.#loading ? 'loading' : this.#rendered ? 'ready' : undefined;
    const message = err ?? (this.#loading ? ABSENCE_LOADING : this.#statusMessage);
    const kind = err ? 'error' : this.#loading ? 'loading' : 'empty';
    if (state) this.element.dataset.state = state;
    else delete this.element.dataset.state;
    this.element.toggleAttribute('data-refreshing', refreshing);
    this.canvas.setAttribute('aria-busy', String(state === 'loading' || refreshing));
    this.#status.textContent = message ?? '';
    this.#status.hidden = message === null;
    this.#status.className = message === null ? 'status' : `status ${kind}`;
    this.#status.setAttribute('role', kind === 'error' ? 'alert' : 'status');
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
