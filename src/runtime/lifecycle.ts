import type { PaintInvalidation } from '../core/painter.js';
import type {
  ChartInteraction,
  ChartScene,
  Inspect,
  MeasureText,
  RenderModel
} from '../core/scene.js';
import { inspectionText } from '../core/labels.js';
import { SceneInput } from './scene-input.js';
import { CanvasPainter } from '../renderers/canvas/renderer.js';
import { canvasFont } from '../renderers/canvas/typography.js';
import type { SceneLayout } from './types.js';

let sharedMeasureContext: CanvasRenderingContext2D | null = null;
let sharedMeasureFont = '';
function measureContext(): CanvasRenderingContext2D {
  if (!sharedMeasureContext) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D is unavailable.');
    sharedMeasureContext = context;
  }
  return sharedMeasureContext;
}

function reportUncaught(error: unknown) {
  if (typeof reportError === 'function') reportError(error);
  else
    queueMicrotask(() => {
      throw error;
    });
}

interface LifecycleOptions<Source> {
  layout?: SceneLayout<Source>;
  onRender?(scene: ChartScene<Source>): void;
  onError?(error: unknown): void;
  invalidate?(reason: PaintInvalidation): void;
}

interface FrameMeasurement {
  width: number;
  height: number;
  style: CSSStyleDeclaration;
}

const FRAME_BUDGET_MS = 20;
const scheduled = new Set<RuntimeLifecycle<unknown>>();
let scheduledFrame = 0;

function scheduleFlush() {
  if (scheduledFrame || !scheduled.size) return;
  scheduledFrame = requestAnimationFrame(flushScheduled);
}

function flushScheduled() {
  scheduledFrame = 0;
  if (!scheduled.size) return;
  const batch = [...scheduled];
  scheduled.clear();

  // Phase 1: Batch DOM reads before any Canvas/DOM writes to prevent read-write layout thrashing.
  const measurements = new Map<RuntimeLifecycle<unknown>, FrameMeasurement>();
  for (let i = 0; i < batch.length; i++) {
    const runtime = batch[i];
    try {
      const m = runtime._measureForFrame();
      if (m) measurements.set(runtime, m);
    } catch (error) {
      reportUncaught(error);
    }
  }

  // Phase 2: Paint within a cooperative frame budget so multi-chart updates avoid >50ms long tasks.
  const start = performance.now();
  let painted = 0;
  for (let i = 0; i < batch.length; i++) {
    const runtime = batch[i];
    if (painted > 0 && performance.now() - start >= FRAME_BUDGET_MS) {
      for (let j = i; j < batch.length; j++) {
        if (!batch[j]._isDisposed) scheduled.add(batch[j]);
      }
      scheduleFlush();
      return;
    }
    const m = measurements.get(runtime);
    if (m && !runtime._isDisposed) {
      try {
        runtime._flushPaint(m);
      } catch (error) {
        reportUncaught(error);
      }
      painted++;
    }
  }
}

const observedRuntimes = new WeakMap<Element, RuntimeLifecycle<unknown>>();
let viewportObserver: IntersectionObserver | null = null;

function observeVisibility(element: Element, runtime: RuntimeLifecycle<unknown>) {
  if (typeof IntersectionObserver === 'undefined') return;
  if (!viewportObserver) {
    viewportObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        observedRuntimes.get(entry.target)?._onVisibilityChange(entry.isIntersecting);
      }
    });
  }
  observedRuntimes.set(element, runtime);
  viewportObserver.observe(element);
}

function unobserveVisibility(element: Element) {
  observedRuntimes.delete(element);
  viewportObserver?.unobserve(element);
}

/** Browser resources and layout invalidation, independent of reading and interaction state. */
export abstract class RuntimeLifecycle<Source> {
  protected abstract readonly session: {
    readonly hidden: ReadonlySet<string>;
    readonly active: ChartInteraction<Source> | null;
    setModel(model: RenderModel<Source> | null): void;
  };
  protected readonly painter: CanvasPainter<Source>;
  protected readonly input: SceneInput<Source>;
  get model() {
    return this.input.scene;
  }
  protected present(...args: Parameters<CanvasPainter<Source>['render']>) {
    if (this.signal.aborted) return;
    this.painter.render(...args);
    this.input.update(args[0]);
  }
  #events = new AbortController();
  protected readonly signal = this.#events.signal;
  #resize: ResizeObserver;
  // Cleared measurements leave layout pending, including while the host is hidden.
  #measurement: { width: number; height: number; font: string } | null = null;
  #visible = true;
  #pixelsDirty = false;
  #lastAriaLabel: string | null = null;

  constructor(
    protected canvas: HTMLElement,
    decoration: HTMLElement,
    inspect: Inspect<Source>,
    protected options: LifecycleOptions<Source>
  ) {
    this.painter = new CanvasPainter(canvas, decoration);
    this.input = new SceneInput(this.painter.root, inspect, this.painter.paths.hit);
    this.painter.onBeforeExport = () => this.#flushForOutput();
    const signal = this.signal;
    this.#resize = new ResizeObserver(() => {
      const { width, height } = canvas.getBoundingClientRect();
      // A hidden host retains its previous dimensions and pending layout work.
      if (width !== this.#measurement?.width || height !== this.#measurement?.height)
        this.#invalidate();
    });
    this.#resize.observe(canvas);
    observeVisibility(canvas, this as unknown as RuntimeLifecycle<unknown>);
    canvas.addEventListener('keydown', (event) => this.keyboard(event), { signal });
    window.addEventListener(
      'resize',
      () => {
        const { width, height } = canvas.getBoundingClientRect();
        if (width !== this.#measurement?.width || height !== this.#measurement?.height) {
          this.#invalidate();
          return;
        }
        const style = getComputedStyle(canvas);
        if (canvasFont(canvas, style) !== this.#measurement?.font) {
          this.#invalidate();
          return;
        }
        if (this.painter.hasColorChange(style)) this.#invalidate('paint');
      },
      { signal }
    );
    window.addEventListener('beforeprint', () => this.#flushForOutput(), { signal });
    this.#watchDensity();
    document.fonts?.addEventListener(
      'loadingdone',
      () => {
        this.painter.invalidate();
        this.#invalidate();
      },
      { signal }
    );
  }
  protected abstract draw(
    scene: ChartScene<Source>,
    style?: CSSStyleDeclaration,
    deferPixels?: boolean
  ): void;
  protected abstract release(): void;
  protected abstract keyboard(event: KeyboardEvent): void;

  /** Check whether any previously resolved color or scheme changed under the current CSS state. */
  hasColorChange(): boolean {
    return this.painter.hasColorChange();
  }
  /** @internal */
  get _isDisposed() {
    return this.signal.aborted;
  }
  /** @internal */
  _onVisibilityChange(visible: boolean) {
    if (this.signal.aborted || this.#visible === visible) return;
    this.#visible = visible;
    if (!visible) {
      if (
        this.model !== null &&
        this.#measurement !== null &&
        scheduled.delete(this as unknown as RuntimeLifecycle<unknown>)
      ) {
        this.#pixelsDirty = true;
      }
      return;
    }
    if (this.#pixelsDirty) {
      this.#pixelsDirty = false;
      const reason: PaintInvalidation = this.#measurement === null ? 'layout' : 'paint';
      if (this.options.invalidate) this.options.invalidate(reason);
      else this.refresh(reason);
    }
  }
  /** @internal */
  _measureForFrame(): FrameMeasurement | null {
    if (this.signal.aborted || !this.options.layout) return null;
    if (!this.#visible && this.model !== null && this.#measurement !== null) {
      this.#pixelsDirty = true;
      return null;
    }
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width <= 0 || height <= 0) return null;
    return { width, height, style: getComputedStyle(this.canvas) };
  }
  /** @internal */
  _flushPaint(measurement: FrameMeasurement) {
    try {
      const deferPixels = !this.#visible && this.model !== null;
      this.paint(this.options.layout, 'paint', measurement, deferPixels);
    } catch (error) {
      this.#measurement = null;
      this.#pixelsDirty = false;
      this.input.update(null);
      this.painter.model = null;
      this.session.setModel(null);
      this.canvas.replaceChildren();
      this.canvas.setAttribute('aria-label', 'Chart rendering failed.');
      this.#lastAriaLabel = 'Chart rendering failed.';
      this.options.onError?.(error);
    }
  }
  #flushForOutput() {
    if (this.signal.aborted || !this.options.layout) return;
    const pending = scheduled.delete(this as unknown as RuntimeLifecycle<unknown>);
    if (!pending && !this.#pixelsDirty) return;
    const reason: PaintInvalidation = this.#measurement === null ? 'layout' : 'paint';
    this.#pixelsDirty = false;
    this.paint(this.options.layout, reason, undefined, false);
  }

  #watchDensity() {
    window.matchMedia(`(resolution:${devicePixelRatio}dppx)`).addEventListener(
      'change',
      () => {
        this.#watchDensity();
        this.#invalidate('paint');
      },
      { once: true, signal: this.signal }
    );
  }
  #invalidate(reason: PaintInvalidation = 'layout') {
    if (reason === 'layout') this.#measurement = null;
    if (reason === 'paint' && !this.#visible && this.model !== null && this.#measurement) {
      this.#pixelsDirty = true;
      return;
    }
    if (this.options.invalidate) this.options.invalidate(reason);
    else this.refresh(reason);
  }
  /** Layout invalidation wins when several requests share a frame. */
  refresh(reason: PaintInvalidation = 'layout') {
    if (this.signal.aborted) return;
    if (reason === 'layout') this.#measurement = null;
    if (reason === 'paint' && !this.#visible && this.model !== null && this.#measurement) {
      this.#pixelsDirty = true;
      return;
    }
    scheduled.add(this as unknown as RuntimeLifecycle<unknown>);
    scheduleFlush();
  }
  /** Synchronous render for a host's coordinated state transaction. */
  paint(
    layout = this.options.layout,
    reason: PaintInvalidation = 'layout',
    preMeasured?: FrameMeasurement,
    deferPixels = false
  ) {
    if (this.signal.aborted || !layout) return;
    this.options.layout = layout;
    if (reason === 'layout') this.#measurement = null;
    const width = preMeasured ? preMeasured.width : this.canvas.getBoundingClientRect().width;
    const height = preMeasured ? preMeasured.height : this.canvas.getBoundingClientRect().height;
    if (width <= 0 || height <= 0) return;
    const style = preMeasured ? preMeasured.style : getComputedStyle(this.canvas);
    const font = canvasFont(this.canvas, style);
    let scene = this.model;
    if (
      !scene ||
      width !== this.#measurement?.width ||
      height !== this.#measurement?.height ||
      font !== this.#measurement?.font
    ) {
      const context = measureContext();
      const measure: MeasureText = (text) => {
        if (sharedMeasureFont !== font) {
          context.font = font;
          sharedMeasureFont = font;
        }
        return context.measureText(text).width;
      };
      measure.fontSize = parseFloat(font);
      scene = layout(width, height, measure, this.session.hidden);
      this.#measurement = { width, height, font };
    }
    this.session.setModel(scene.navigation ?? scene);
    this.draw(scene, style, deferPixels);
    this.#pixelsDirty = deferPixels;
    this.options.onRender?.(scene);
  }
  anchor(target: ChartInteraction<Source>) {
    return this.model?.interactionByKey.get(target.key)?.anchor ?? null;
  }
  protected announce() {
    const active = this.session.active;
    const label = active ? inspectionText(active) : (this.model?.ariaLabel ?? 'ScopeDB chart');
    if (label !== this.#lastAriaLabel) {
      this.#lastAriaLabel = label;
      this.canvas.setAttribute('aria-label', label);
    }
  }
  dispose() {
    if (this.signal.aborted) return;
    this.#events.abort();
    scheduled.delete(this as unknown as RuntimeLifecycle<unknown>);
    if (!scheduled.size && scheduledFrame) {
      cancelAnimationFrame(scheduledFrame);
      scheduledFrame = 0;
    }
    this.#resize.disconnect();
    unobserveVisibility(this.canvas);
    this.release();
    this.input.dispose();
    this.painter.dispose();
  }
}
