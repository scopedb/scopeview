import type { PaintState, ScenePainter } from '../../core/painter.js';
import type {
  ChartInteraction,
  ChartScene,
  Inspect,
  PlotRect,
  SceneInteraction,
  SceneMark
} from '../../core/scene.js';
import type { TimeWindow } from '../../data/time.js';
import type { ResultRow } from '../../data/result.js';
import { CanvasSurface } from './surface.js';
import { SceneInput } from '../../runtime/scene-input.js';
import { CanvasPaths } from './paths.js';
import { contrastingInk, inspectionFill } from './contrast.js';
import {
  type AxisHighlightPill,
  fitLabel,
  resolveAxisHighlightPill,
  xTickOverlapsPill
} from '../../core/labels.js';
import { ABSENCE_PARTIAL } from '../../data/absence.js';
import {
  absenceHatchSpacing as tokenAbsenceHatchSpacing,
  activeSampleRadius as tokenActiveSampleRadius,
  cellHoverLightness as tokenCellHoverLightness,
  dashAbsence as tokenDashAbsence,
  dashContext as tokenDashContext,
  dashGuide as tokenDashGuide,
  dashSeries as tokenDashSeries,
  donutPinnedWidth as tokenDonutPinnedWidth,
  frameDark as tokenFrameDark,
  frameInner as tokenFrameInner,
  frameLight as tokenFrameLight,
  hoverWidth as tokenHoverWidth,
  labelSize as tokenLabelSize,
  lineHoverWidth as tokenLineHoverWidth,
  linePinnedWidth as tokenLinePinnedWidth,
  lineWidth as tokenLineWidth,
  mutedOpacity as tokenMutedOpacity,
  pinnedWidth as tokenPinnedWidth,
  pointHoverGrowth as tokenPointHoverGrowth,
  pointMutedOpacity as tokenPointMutedOpacity,
  pointPinnedGrowth as tokenPointPinnedGrowth,
  pointSeparator as tokenPointSeparator,
  pointStroke as tokenPointStroke,
  railHeight as tokenRailHeight,
  rangeOpacity as tokenRangeOpacity,
  ruleWidth as tokenRuleWidth,
  sampleRadius as tokenSampleRadius,
  sampleStroke as tokenSampleStroke,
  seamWidth as tokenSeamWidth
} from '../../theme/visual-tokens.js';
import { canvasFont } from './typography.js';
export interface CanvasDiagnostics {
  strategy: 'direct' | 'cached';
  surfaces: number;
  /** Nominal RGBA backing bytes, including the detached static cache. */
  backingBytes: number;
  basePaints: number;
  frames: number;
}

interface CachedColor {
  expanded: string;
  scheme: string;
  currentColor: string;
  resolved: string;
}

const resolvedColorCache = new Map<string, string>();
const darkSchemeQuery =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;
const forcedColorsQuery =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(forced-colors: active)')
    : null;
const canonicalRgb =
  /^(?:rgb\(\s*(?:25[0-5]|2[0-4]\d|1?\d?\d)\s*,\s*(?:25[0-5]|2[0-4]\d|1?\d?\d)\s*,\s*(?:25[0-5]|2[0-4]\d|1?\d?\d)\s*\)|rgba\(\s*(?:25[0-5]|2[0-4]\d|1?\d?\d)\s*,\s*(?:25[0-5]|2[0-4]\d|1?\d?\d)\s*,\s*(?:25[0-5]|2[0-4]\d|1?\d?\d)\s*,\s*(?:0|1|0?\.\d+)\s*\))$/;

function usesCurrentColor(value: string): boolean {
  return value.toLowerCase().includes('currentcolor');
}

function effectiveScheme(style: CSSStyleDeclaration): string {
  const cs = style.colorScheme;
  const base =
    cs === 'dark' || cs === 'only dark'
      ? 'd'
      : cs?.includes('dark')
        ? darkSchemeQuery?.matches
          ? 'd'
          : 'l'
        : 'l';
  return forcedColorsQuery?.matches ? `${base}f` : base;
}

function hexToRgb(value: string): string | null {
  if (value.charCodeAt(0) !== 35) return null;
  const len = value.length;
  if (len === 7) {
    const n = Number.parseInt(value.slice(1), 16);
    if (Number.isNaN(n)) return null;
    return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
  }
  if (len === 4) {
    const r = Number.parseInt(value[1], 16);
    const g = Number.parseInt(value[2], 16);
    const b = Number.parseInt(value[3], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return `rgb(${r * 17}, ${g * 17}, ${b * 17})`;
  }
  return null;
}

function expandCssVars(value: string, style: CSSStyleDeclaration, depth = 0): string {
  if (depth >= 8 || !value.includes('var(')) return value;
  let out = '';
  let i = 0;
  while (i < value.length) {
    const start = value.indexOf('var(', i);
    if (start === -1) {
      out += value.slice(i);
      break;
    }
    out += value.slice(i, start);
    let depthParen = 1;
    let end = start + 4;
    let comma = -1;
    while (end < value.length && depthParen > 0) {
      const ch = value.charCodeAt(end);
      if (ch === 40) depthParen++;
      else if (ch === 41) depthParen--;
      else if (ch === 44 && depthParen === 1 && comma === -1) comma = end;
      if (depthParen > 0) end++;
    }
    if (depthParen !== 0) {
      out += value.slice(start);
      break;
    }
    const name = value.slice(start + 4, comma === -1 ? end : comma).trim();
    const raw = style.getPropertyValue(name).trim();
    if (raw) {
      out += expandCssVars(raw, style, depth + 1);
    } else if (comma !== -1) {
      out += expandCssVars(value.slice(comma + 1, end).trim(), style, depth + 1);
    }
    i = end + 1;
  }
  return out;
}

/** Paints immutable scenes in CSS pixels; all interaction is projected host state. */
export class CanvasPainter<Source = ResultRow> implements ScenePainter<Source> {
  model: ChartScene<Source> | null = null;
  readonly root = document.createElement('div');
  private output = new CanvasSurface('marks');
  private cache: CanvasSurface | null = null;
  private probe = document.createElement('span');
  private colors = new Map<string, CachedColor>();
  private inspectionColors = new Map<string, string>();
  private targets = new Map<string, SceneMark[]>();
  readonly paths = new CanvasPaths();
  private state: PaintState = { inspectionKey: null, range: null };
  #font = '';
  #fontFamily = 'sans-serif';
  #fontSize: number = tokenLabelSize;
  #style: CSSStyleDeclaration | null = null;
  #scheme = 'l';
  #scaleX = 1;
  #scaleY = 1;
  #lastCenterKey = '';
  private disposed = false;
  private baseInvalid = true;
  private pixelsDeferred = false;
  private basePaints = 0;
  private frames = 0;
  private cacheContext = '';
  onBeforeExport: (() => void) | null = null;

  constructor(
    private container: HTMLElement,
    private decoration: HTMLElement
  ) {
    this.root.className = 'plot plot-canvas';
    this.root.dataset.renderer = 'canvas';
    this.root.setAttribute('aria-hidden', 'true');
    this.root.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden';
    // The DPR-sized bitmap already contains antialiasing. Fractional CSS boxes
    // must not filter those pixels again when the browser composes the page.
    this.output.canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated;pointer-events:none';
    const flushForExport = () => {
      this.onBeforeExport?.();
      if (this.pixelsDeferred && this.model && !this.disposed) this.render(this.model, this.state);
    };
    const canvas = this.output.canvas;
    const nativeToDataURL = canvas.toDataURL;
    canvas.toDataURL = (...args: Parameters<HTMLCanvasElement['toDataURL']>) => {
      flushForExport();
      return nativeToDataURL.apply(canvas, args);
    };
    const nativeToBlob = canvas.toBlob;
    canvas.toBlob = (...args: Parameters<HTMLCanvasElement['toBlob']>) => {
      flushForExport();
      return nativeToBlob.apply(canvas, args);
    };
    this.probe.hidden = true;
    this.root.append(this.output.canvas, this.probe);
    container.prepend(this.root);
  }
  get diagnostics(): Readonly<CanvasDiagnostics> {
    return {
      strategy: this.cache ? 'cached' : 'direct',
      surfaces: this.disposed ? 0 : this.cache ? 2 : 1,
      backingBytes: this.output.backingBytes + (this.cache?.backingBytes ?? 0),
      basePaints: this.basePaints,
      frames: this.frames
    };
  }
  /** External resources (for example, a loaded font) can change without new geometry. */
  invalidate() {
    this.baseInvalid = true;
  }
  /** Check whether any previously resolved color or scheme changed under the current CSS state. */
  hasColorChange(computedStyle?: CSSStyleDeclaration): boolean {
    if (this.disposed || !this.colors.size) return false;
    const style = computedStyle ?? getComputedStyle(this.container);
    const scheme = effectiveScheme(style);
    for (const [value, entry] of this.colors) {
      const expanded = expandCssVars(value, style);
      const currentColor = usesCurrentColor(expanded) ? style.color : '';
      if (
        expanded !== entry.expanded ||
        scheme !== entry.scheme ||
        currentColor !== entry.currentColor
      ) {
        if (this.resolveExpanded(expanded, scheme, style) !== entry.resolved) return true;
      }
    }
    return false;
  }
  private resolveExpanded(expanded: string, scheme: string, style: CSSStyleDeclaration): string {
    if (!expanded || expanded === 'none' || expanded === 'transparent') return 'transparent';
    const forced = scheme.endsWith('f');
    if (!forced) {
      const hex = hexToRgb(expanded);
      if (hex) return hex;
      if (canonicalRgb.test(expanded)) return expanded;
    }
    const dynamicCurrent = usesCurrentColor(expanded);
    const cacheKey = dynamicCurrent
      ? `${scheme}\0${style.color}\0${expanded}`
      : `${scheme}\0${expanded}`;
    const shared = resolvedColorCache.get(cacheKey);
    if (shared !== undefined) return shared;
    this.probe.style.color = expanded;
    const resolved = getComputedStyle(this.probe).color;
    if (resolvedColorCache.size >= 512) resolvedColorCache.clear();
    resolvedColorCache.set(cacheKey, resolved);
    return resolved;
  }
  private color(value: string) {
    if (value === 'none' || value === 'transparent') return 'transparent';
    const entry = this.colors.get(value);
    if (entry) return entry.resolved;
    const style = this.#style ?? getComputedStyle(this.container);
    const scheme = this.#style ? this.#scheme : effectiveScheme(style);
    const expanded = expandCssVars(value, style);
    const currentColor = usesCurrentColor(expanded) ? style.color : '';
    const resolved = this.resolveExpanded(expanded, scheme, style);
    this.colors.set(value, { expanded, scheme, currentColor, resolved });
    return resolved;
  }
  private inspectionFill(fill: string, step?: number) {
    const key = `${fill}:${step ?? ''}`;
    let paint = this.inspectionColors.get(key);
    if (!paint) {
      paint = inspectionFill(this.color(fill), this.color('var(--color-surface)'), step);
      this.inspectionColors.set(key, paint);
    }
    return paint;
  }
  render(
    scene: ChartScene<Source>,
    state: PaintState = this.state,
    computedStyle?: CSSStyleDeclaration,
    deferPixels = false
  ) {
    if (this.disposed) return;
    if (!(scene.width > 0 && scene.height > 0 && Number.isFinite(scene.width + scene.height)))
      throw new Error('Scene dimensions must be finite and positive.');
    if (!this.container.contains(this.root)) this.container.prepend(this.root);
    const geometryChanged = scene !== this.model;
    if (geometryChanged) {
      this.paths.clear();
      this.targets.clear();
      for (const mark of scene.marks) {
        if (!mark.key) continue;
        let targets = this.targets.get(mark.key);
        if (!targets) {
          targets = [];
          this.targets.set(mark.key, targets);
        }
        targets.push(mark);
      }
    }
    this.model = scene;
    this.state = {
      inspectionKey: state.inspectionKey,
      hoverKey: state.hoverKey ?? null,
      linkedInspectionKey: state.linkedInspectionKey,
      linkedCursor: state.linkedCursor,
      inspectionPinned: state.inspectionPinned ?? false,
      inspectionSeries: state.inspectionSeries ?? null,
      selectedKey: state.selectedKey ?? (state.inspectionPinned ? state.inspectionKey : null),
      range: state.range && { ...state.range }
    };
    const pointerEvents = scene.interactive === false ? 'none' : '';
    if (this.root.style.pointerEvents !== pointerEvents)
      this.root.style.pointerEvents = pointerEvents;
    if (this.root.dataset.hitMode !== scene.hitMode) this.root.dataset.hitMode = scene.hitMode;
    const centerKey = scene.center ? `${scene.center.value}\0${scene.center.label}` : '';
    if (centerKey !== this.#lastCenterKey) {
      this.#lastCenterKey = centerKey;
      this.decoration.replaceChildren();
      if (scene.center) {
        const center = document.createElement('div'),
          value = document.createElement('strong'),
          label = document.createElement('span');
        center.className = 'center';
        value.textContent = scene.center.value;
        label.textContent = scene.center.label;
        center.append(value, label);
        this.decoration.append(center);
      }
    }
    if (deferPixels) {
      this.pixelsDeferred = true;
      this.baseInvalid = true;
      return;
    }
    this.pixelsDeferred = false;
    const style = computedStyle ?? getComputedStyle(this.container);
    this.#style = style;
    const scheme = effectiveScheme(style);
    this.#scheme = scheme;
    let paintsChanged = false;
    for (const [value, entry] of this.colors) {
      const expanded = expandCssVars(value, style);
      const currentColor = usesCurrentColor(expanded) ? style.color : '';
      if (
        expanded === entry.expanded &&
        scheme === entry.scheme &&
        currentColor === entry.currentColor
      )
        continue;
      const resolved = this.resolveExpanded(expanded, scheme, style);
      if (resolved !== entry.resolved) paintsChanged = true;
      entry.expanded = expanded;
      entry.scheme = scheme;
      entry.currentColor = currentColor;
      entry.resolved = resolved;
    }
    if (paintsChanged) this.inspectionColors.clear();
    const font = canvasFont(this.container, style);
    this.#fontSize = parseFloat(font);
    this.#fontFamily = font.slice(font.indexOf(' ') + 1);
    const fontChanged = font !== this.#font;
    this.#font = font;
    const density = window.devicePixelRatio || 1;
    const pixelsChanged =
      this.output.canvas.width !== Math.round(scene.width * density) ||
      this.output.canvas.height !== Math.round(scene.height * density);
    this.output.resize(scene.width, scene.height, density);
    // Row count is unrelated to painting cost (a line can contain 10,000 vertices).
    const dense =
      scene.marks.length >= 512 ||
      scene.marks.some((mark) => mark.kind === 'path' && mark.d.length >= 8192);
    const cached = scene.interactive !== false && dense;
    if (cached) {
      const cacheMissing = !this.cache;
      this.cache ??= new CanvasSurface('cache');
      this.cache.resize(scene.width, scene.height, density);
      if (
        this.baseInvalid ||
        cacheMissing ||
        geometryChanged ||
        fontChanged ||
        pixelsChanged ||
        paintsChanged
      )
        this.baseInvalid = true;
    } else {
      this.cache?.dispose();
      this.cache = null;
    }
    try {
      this.frame();
      this.baseInvalid = false;
    } finally {
      this.#style = null;
    }
  }
  private clipped(ctx: CanvasRenderingContext2D, draw: () => void) {
    ctx.save();
    try {
      const clip = this.model!.clipRect ?? this.model!.rect;
      if (clip) {
        ctx.beginPath();
        ctx.rect(clip.x, clip.y, clip.width, clip.height);
        ctx.clip();
      }
      draw();
    } finally {
      ctx.restore();
    }
  }
  private base(ctx: CanvasRenderingContext2D) {
    this.basePaints++;
    ctx.save();
    try {
      this.axes(ctx);
    } finally {
      ctx.restore();
    }
    const context = this.emphasisContext();
    this.clipped(ctx, () => {
      if (this.model!.partial) {
        ctx.save();
        ctx.fillStyle = this.color('var(--color-chart-absence-partial)');
        this.rectangle(ctx, this.model!.partial!);
        ctx.restore();
      }
      if (this.model!.gaps?.length) {
        const plot = this.model!.rect;
        const absenceDash = tokenDashAbsence as number[];
        const absenceBorder = 'var(--color-chart-absence-border)';
        for (const gap of this.model!.gaps) {
          ctx.save();
          ctx.fillStyle = this.color(
            gap.omitted ? 'var(--color-chart-absence-omitted)' : 'var(--color-chart-absence-gap)'
          );
          this.rectangle(ctx, gap);
          if (gap.omitted) {
            if (gap.width > 1 && gap.height > 1) {
              ctx.setLineDash(absenceDash);
              ctx.strokeStyle = this.color(absenceBorder);
              ctx.lineWidth = tokenRuleWidth;
              ctx.strokeRect(gap.x + 0.5, gap.y + 0.5, gap.width - 1, gap.height - 1);
            }
          } else {
            ctx.save();
            ctx.beginPath();
            ctx.rect(gap.x, gap.y, gap.width, gap.height);
            ctx.clip();
            ctx.strokeStyle = this.color('var(--color-chart-absence-hatch)');
            ctx.lineWidth = tokenRuleWidth;
            ctx.beginPath();
            for (
              let offset = -gap.height;
              offset < gap.width + gap.height;
              offset += tokenAbsenceHatchSpacing
            ) {
              ctx.moveTo(gap.x + offset, gap.y + gap.height);
              ctx.lineTo(gap.x + offset + gap.height, gap.y);
            }
            ctx.stroke();
            ctx.restore();
            ctx.setLineDash(absenceDash);
            if (plot) {
              if (gap.x > plot.x + 0.5)
                this.line(ctx, gap.x, gap.y, gap.x, gap.y + gap.height, absenceBorder);
              if (gap.x + gap.width < plot.x + plot.width - 0.5)
                this.line(
                  ctx,
                  gap.x + gap.width,
                  gap.y,
                  gap.x + gap.width,
                  gap.y + gap.height,
                  absenceBorder
                );
            }
            ctx.setLineDash([]);
            if (gap.width >= 36 && gap.height >= this.#fontSize + 8) {
              ctx.font = this.#font;
              const text = fitLabel(
                gap.label,
                gap.width - 12,
                (value) => ctx.measureText(value).width
              );
              if (text) {
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.lineWidth = 3;
                ctx.lineJoin = 'round';
                ctx.strokeStyle = this.color('var(--color-surface)');
                ctx.strokeText(text, gap.x + gap.width / 2, gap.y + gap.height / 2);
                ctx.fillStyle = this.color('var(--color-text-secondary)');
                ctx.fillText(text, gap.x + gap.width / 2, gap.y + gap.height / 2);
              }
            }
          }
          ctx.restore();
        }
      }
      for (const mark of this.model!.marks) {
        const muted =
          (context.key &&
            mark.key &&
            mark.key !== context.key &&
            mark.key !== this.state.selectedKey) ||
          (context.series && mark.series && mark.series !== context.series);
        this.mark(
          ctx,
          mark,
          muted
            ? this.model!.emphasis === 'point'
              ? tokenPointMutedOpacity
              : tokenMutedOpacity
            : 1
        );
      }
      if (this.model!.annotations?.length && this.model!.rect) {
        const plot = this.model!.rect;
        const anns = this.model!.annotations;
        const surface = this.color('var(--color-surface)');
        const obs: [number, number, number, number, number][] = [];
        const boxes: [number, number, number, number][] = [];
        ctx.save();
        for (let i = 0; i < anns.length; i++) {
          const a = anns[i];
          const isLine = a.kind === 'line';
          const cy = isLine ? plot.y + 4 : a.y;
          const r = isLine ? 3 : 4;
          const pad = isLine ? 5 : 7;
          if (isLine) {
            ctx.setLineDash(tokenDashContext as number[]);
            this.line(ctx, a.x, plot.y, a.x, plot.y + plot.height, a.color);
            ctx.setLineDash([]);
          }
          ctx.beginPath();
          ctx.arc(a.x, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = this.color(a.color);
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = surface;
          ctx.stroke();
          obs.push([i, a.x - pad, a.x + pad, cy - pad, cy + pad]);
        }
        ctx.font = `${this.#fontSize}px ${this.#fontFamily}`;
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = surface;
        const labelColor = this.color('var(--color-text-secondary)');
        const halfH = Math.ceil(this.#fontSize * 0.55) + 1;
        const hits = (owner: number, l: number, r: number, t: number, b: number) =>
          boxes.some(([bl, br, bt, bb]) => l < br + 4 && r > bl - 4 && t < bb + 2 && b > bt - 2) ||
          obs.some(([o, ol, or, ot, ob]) => o !== owner && l < or && r > ol && t < ob && b > ot);
        for (let i = 0; i < anns.length; i++) {
          const a = anns[i];
          if (!a.label) continue;
          const y = a.kind === 'point' ? Math.max(plot.y + 10, a.y - 10) : plot.y + 10;
          const t = y - halfH;
          const b = y + halfH;
          const fullW = ctx.measureText(a.label).width + 8;
          const rightSpace = plot.x + plot.width - a.x;
          const leftSpace = a.x - plot.x;
          const dirs =
            rightSpace >= fullW || rightSpace >= leftSpace
              ? ([1, -1] as const)
              : ([-1, 1] as const);
          for (const dir of dirs) {
            const x = a.x + dir * 6;
            const avail = Math.min(120, dir > 0 ? plot.x + plot.width - x - 2 : x - plot.x - 2);
            if (avail < 20) continue;
            const text = fitLabel(a.label, avail, (v) => ctx.measureText(v).width);
            if (!text) continue;
            const w = ctx.measureText(text).width;
            const l = dir > 0 ? x : x - w;
            const r = dir > 0 ? x + w : x;
            if (hits(i, l, r, t, b)) continue;
            ctx.textAlign = dir > 0 ? 'left' : 'right';
            ctx.strokeText(text, x, y);
            ctx.fillStyle = labelColor;
            ctx.fillText(text, x, y);
            boxes.push([l, r, t, b]);
            break;
          }
        }
        ctx.restore();
      }
    });
  }
  private emphasisContext() {
    const scene = this.model!;
    const value = this.state.inspectionKey
      ? scene.interactionByKey.get(this.state.inspectionKey)
      : null;
    return {
      key: scene.emphasis === 'point' ? (value?.key ?? null) : null,
      series:
        scene.emphasis === 'series' &&
        value?.points.some((point) => point.series === this.state.inspectionSeries)
          ? (this.state.inspectionSeries ?? null)
          : null
    };
  }
  private rectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius = 0
  ) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    if (r > 0) {
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + width, y, x + width, y + height, r);
      ctx.arcTo(x + width, y + height, x, y + height, r);
      ctx.arcTo(x, y + height, x, y, r);
      ctx.arcTo(x, y, x + width, y, r);
      ctx.closePath();
    } else {
      ctx.rect(x, y, width, height);
    }
  }
  private mark(ctx: CanvasRenderingContext2D, mark: SceneMark, prominence = 1) {
    const alpha = ('opacity' in mark ? (mark.opacity ?? 1) : 1) * prominence;
    if (mark.kind === 'rect') {
      const hasExtended =
        !!mark.gradient?.length || !!mark.hatch || !!mark.stroke || (mark.radius ?? 0) > 0;
      if (!hasExtended) {
        if (mark.fill === 'none') return;
        ctx.fillStyle = this.color(mark.fill);
        if (alpha !== 1) ctx.globalAlpha = alpha;
        this.rectangle(ctx, mark);
        if (alpha !== 1) ctx.globalAlpha = 1;
        return;
      }
      if (mark.width <= 0 || mark.height <= 0) return;
      ctx.save();
      try {
        if (alpha !== 1) ctx.globalAlpha = alpha;
        const radius = mark.radius ?? 0;
        if (mark.gradient?.length) {
          const grad = ctx.createLinearGradient(mark.x, mark.y, mark.x + mark.width, mark.y);
          const count = mark.gradient.length;
          for (let i = 0; i < count; i++)
            grad.addColorStop(count === 1 ? 0 : i / (count - 1), this.color(mark.gradient[i]));
          this.rectPath(ctx, mark.x, mark.y, mark.width, mark.height, radius);
          ctx.fillStyle = grad;
          ctx.fill();
        } else if (mark.fill !== 'none') {
          this.rectPath(ctx, mark.x, mark.y, mark.width, mark.height, radius);
          ctx.fillStyle = this.color(mark.fill);
          ctx.fill();
        }
        if (mark.hatch) {
          ctx.save();
          this.rectPath(ctx, mark.x, mark.y, mark.width, mark.height, radius);
          ctx.clip();
          const lightInk = this.ink(mark.fill) === '#ffffff';
          ctx.strokeStyle = lightInk ? 'rgba(255, 255, 255, 0.17)' : 'rgba(0, 0, 0, 0.15)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          const step = 8;
          for (let px = mark.x - mark.height; px < mark.x + mark.width + step; px += step) {
            ctx.moveTo(px, mark.y + mark.height);
            ctx.lineTo(px + mark.height, mark.y);
          }
          ctx.stroke();
          ctx.restore();
        }
        if (mark.stroke && mark.stroke !== 'none') {
          const sw = mark.strokeWidth ?? 1;
          const inset = Math.min(sw / 2, mark.width / 2, mark.height / 2);
          ctx.strokeStyle = this.color(mark.stroke);
          ctx.lineWidth = sw;
          ctx.setLineDash((mark.dash as number[] | undefined) ?? []);
          this.rectPath(
            ctx,
            mark.x + inset,
            mark.y + inset,
            Math.max(0, mark.width - inset * 2),
            Math.max(0, mark.height - inset * 2),
            Math.max(0, radius - inset)
          );
          ctx.stroke();
        }
      } finally {
        ctx.restore();
      }
      return;
    }
    if (mark.kind === 'circle') {
      ctx.fillStyle = this.color(mark.fill);
      if (alpha !== 1) ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(mark.x, mark.y, mark.radius, 0, Math.PI * 2);
      if (mark.fill !== 'none') ctx.fill();
      if (mark.stroke !== 'none') {
        ctx.strokeStyle = this.color(mark.stroke ?? 'var(--color-surface)');
        ctx.lineWidth = tokenPointStroke;
        ctx.stroke();
      }
      if (alpha !== 1) ctx.globalAlpha = 1;
      return;
    }
    ctx.save();
    try {
      ctx.fillStyle = this.color(mark.fill);
      ctx.globalAlpha = alpha;
      ctx.lineWidth =
        mark.kind === 'path' && mark.strokeWidth !== undefined
          ? mark.strokeWidth
          : mark.fill === 'none'
            ? tokenLineWidth
            : tokenSeamWidth;
      ctx.strokeStyle = this.color(
        mark.kind === 'path' ? (mark.stroke ?? 'transparent') : 'var(--color-surface)'
      );
      if (mark.kind === 'path') {
        const path = this.paths.path(mark);
        if (mark.fill !== 'none') ctx.fill(path);
        if (mark.stroke && mark.stroke !== 'none') {
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.setLineDash(
            (mark.dash as number[] | undefined) ??
              (mark.dashed ? (tokenDashSeries as number[]) : [])
          );
          ctx.stroke(path);
        }
      } else {
        if (mark.contrastAgainst)
          ctx.fillStyle = this.ink(mark.contrastAgainst, mark.fill, mark.contrastInks);
        ctx.font = `${mark.fontWeight ?? 400} ${mark.fontSize ?? this.#fontSize}px ${this.#fontFamily}`;
        ctx.textAlign =
          mark.align === 'end' ? 'right' : mark.align === 'center' ? 'center' : 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(mark.text, mark.x, mark.y);
      }
    } finally {
      ctx.restore();
    }
  }
  private ink(
    background: string,
    fallback = 'var(--color-text-primary)',
    preferred: readonly string[] = []
  ) {
    return contrastingInk(
      this.color(background),
      this.color('var(--color-surface)'),
      this.color(fallback),
      preferred.map((color) => this.color(color))
    );
  }
  /** Snap straight edges in backing pixels, preserving marks narrower than one pixel. */
  private rectangle(ctx: CanvasRenderingContext2D, rect: PlotRect) {
    const a = this.#scaleX;
    const d = this.#scaleY;
    let x = rect.x;
    let width = rect.width;
    if (width * a >= 1) {
      const edge = Math.round(x * a);
      x = edge / a;
      width = (Math.round((rect.x + rect.width) * a) - edge) / a;
    }
    let y = rect.y;
    let height = rect.height;
    if (height * d >= 1) {
      const edge = Math.round(y * d);
      y = edge / d;
      height = (Math.round((rect.y + rect.height) * d) - edge) / d;
    }
    ctx.fillRect(x, y, width, height);
  }
  /** A reading rail uses the row gutter so source fill and label ink stay intact. */
  private readingRail(ctx: CanvasRenderingContext2D, rect: PlotRect) {
    const clip = this.model!.clipRect ?? this.model!.rect;
    if (!clip || rect.width <= 0 || rect.height <= 0) return;
    const below = rect.y + rect.height,
      above = rect.y - tokenRailHeight,
      y = below + tokenRailHeight <= clip.y + clip.height ? below : above;
    if (y < clip.y) return;
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.color('var(--color-chart-inspection-accent, var(--color-text-primary))');
    ctx.fillRect(rect.x, y, rect.width, tokenRailHeight);
  }
  /** Separate the target from both the host surface and its own source fill. */
  private entityOutline(
    ctx: CanvasRenderingContext2D,
    rect: PlotRect & { startClipped?: boolean; endClipped?: boolean },
    fill: string
  ) {
    if (rect.width < 10 || rect.height < 10) {
      this.readingRail(ctx, rect);
      return;
    }
    const outer = this.ink('var(--color-surface)') === '#ffffff' ? tokenFrameDark : tokenFrameLight;
    const frame = (inset: number, weight: number, color: string) => {
      const x = rect.x + inset,
        y = rect.y + inset,
        width = rect.width - inset * 2,
        height = rect.height - inset * 2;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, width, weight);
      ctx.fillRect(x, y + height - weight, width, weight);
      if (!rect.startClipped) ctx.fillRect(x, y + weight, weight, height - weight * 2);
      if (!rect.endClipped)
        ctx.fillRect(x + width - weight, y + weight, weight, height - weight * 2);
    };
    ctx.globalAlpha = 1;
    frame(0, outer, this.color('var(--color-chart-inspection-accent, var(--color-text-primary))'));
    frame(outer, tokenFrameInner, this.ink(fill));
  }
  /** Inspection decorates geometry without covering labels or changing data paint. */
  private outline(
    ctx: CanvasRenderingContext2D,
    mark: SceneMark,
    pinned = this.state.inspectionPinned
  ) {
    if (mark.kind === 'text' || mark.fill === 'transparent') return;
    if (mark.kind === 'rect' && this.model?.viewport) {
      this.entityOutline(ctx, mark, mark.fill);
      return;
    }
    // A tiny positive bar must retain its data ink instead of becoming all border.
    if (mark.kind === 'rect' && (mark.width < 4 || mark.height < 4)) return;
    ctx.save();
    try {
      if (mark.kind === 'path' && mark.fill === 'none') {
        ctx.strokeStyle = this.color(mark.stroke ?? 'var(--color-text-primary)');
        ctx.lineWidth = pinned ? tokenLinePinnedWidth : tokenLineHoverWidth;
        ctx.lineCap = 'round';
        ctx.setLineDash(mark.dashed ? (tokenDashSeries as number[]) : []);
        ctx.stroke(this.paths.path(mark));
        return;
      }
      const draw = () => {
        if (mark.kind === 'rect') {
          const inset = Math.min(ctx.lineWidth / 2, mark.width / 2, mark.height / 2);
          ctx.strokeRect(
            mark.x + inset,
            mark.y + inset,
            mark.width - inset * 2,
            mark.height - inset * 2
          );
        } else if (mark.kind === 'circle') {
          ctx.beginPath();
          ctx.arc(mark.x, mark.y, Math.max(0, mark.radius - ctx.lineWidth / 2), 0, Math.PI * 2);
          ctx.stroke();
        } else ctx.stroke(this.paths.path(mark));
      };
      ctx.globalAlpha = 1;
      ctx.lineWidth =
        pinned && this.model?.emphasis === 'radial'
          ? tokenDonutPinnedWidth
          : pinned
            ? tokenPinnedWidth
            : tokenHoverWidth;
      ctx.strokeStyle = this.ink(mark.fill);
      draw();
    } finally {
      ctx.restore();
    }
  }
  private emphasizeRectangle(
    ctx: CanvasRenderingContext2D,
    mark: Extract<SceneMark, { kind: 'rect' }>,
    fill: string,
    composite?: GlobalCompositeOperation
  ) {
    ctx.save();
    try {
      if (composite) ctx.globalCompositeOperation = composite;
      ctx.fillStyle = fill;
      this.rectangle(ctx, mark);
    } finally {
      ctx.restore();
    }
  }
  private peerOutlines(
    ctx: CanvasRenderingContext2D,
    peerKeys: readonly string[],
    activeKey: string
  ) {
    ctx.save();
    try {
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = this.color('var(--color-text-brand)');
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 2]);
      for (const peerKey of peerKeys) {
        if (peerKey === activeKey) continue;
        for (const mark of this.targets.get(peerKey) ?? []) {
          if (mark.kind !== 'rect' || mark.fill === 'transparent') continue;
          if (mark.width < 3 || mark.height < 4) {
            ctx.fillStyle = this.color('var(--color-text-brand)');
            ctx.fillRect(mark.x, mark.y + mark.height, Math.max(2, mark.width), 2);
            continue;
          }
          this.rectPath(
            ctx,
            mark.x + 0.75,
            mark.y + 0.75,
            Math.max(0, mark.width - 1.5),
            Math.max(0, mark.height - 1.5),
            Math.max(0, (mark.radius ?? 0) - 0.75)
          );
          ctx.stroke();
        }
      }
    } finally {
      ctx.restore();
    }
  }
  private targetOutline(
    ctx: CanvasRenderingContext2D,
    value: SceneInteraction<Source>,
    pinned = false
  ) {
    for (const mark of this.targets.get(value.key) ?? []) {
      if (mark.kind === 'path' && this.model?.emphasis === 'radial' && value.radial && !pinned) {
        // The outer edge is the hover cue; retain the quiet surface-colored seams.
        this.mark(ctx, { ...mark, d: value.radial.expandedPath });
      } else if (mark.kind === 'rect' && this.model?.emphasis === 'row') {
        if (mark.fill === 'transparent') {
          if (pinned) this.readingRail(ctx, { ...mark, height: mark.height - tokenRailHeight });
        } else if (!pinned) this.emphasizeRectangle(ctx, mark, this.inspectionFill(mark.fill));
      } else if (mark.kind === 'rect' && this.model?.emphasis === 'matrix') {
        if (mark.width < 4 || mark.height < 4) continue;
        ctx.save();
        try {
          ctx.globalAlpha = 1;
          const outer = pinned ? tokenPinnedWidth : tokenHoverWidth;
          const radius = mark.radius ?? 0;
          const drawFrame = (inset: number, width: number, color: string) => {
            const w = mark.width - inset * 2;
            const h = mark.height - inset * 2;
            if (w <= 0 || h <= 0) return;
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            this.rectPath(ctx, mark.x + inset, mark.y + inset, w, h, Math.max(0, radius - inset));
            ctx.stroke();
          };
          drawFrame(
            outer / 2,
            outer,
            this.color('var(--color-chart-inspection-accent, var(--color-text-primary))')
          );
          if (mark.width >= 10 && mark.height >= 10)
            drawFrame(outer + 0.5, 1, this.color('var(--color-surface)'));
        } finally {
          ctx.restore();
        }
      } else if (mark.kind === 'rect' && this.model?.emphasis === 'cell') {
        if (pinned) this.outline(ctx, mark, true);
        else {
          const paint = this.inspectionFill(mark.fill, tokenCellHoverLightness);
          this.emphasizeRectangle(ctx, mark, paint, 'source-atop');
          for (const label of this.targets.get(value.key) ?? [])
            if (label.kind === 'text') this.mark(ctx, { ...label, contrastAgainst: paint });
        }
      } else if (mark.kind === 'circle' && this.model?.emphasis === 'point') {
        // Transient readings use the source hue; a neutral ring identifies durable selection.
        ctx.save();
        try {
          ctx.globalAlpha = 1;
          ctx.beginPath();
          ctx.arc(
            mark.x,
            mark.y,
            mark.radius + (pinned ? tokenPointPinnedGrowth : tokenPointHoverGrowth),
            0,
            Math.PI * 2
          );
          ctx.fillStyle = this.color(mark.fill);
          ctx.fill();
          ctx.lineWidth = tokenPointSeparator;
          ctx.strokeStyle = this.color('var(--color-surface)');
          ctx.stroke();
          ctx.lineWidth = pinned ? tokenPinnedWidth : tokenHoverWidth;
          ctx.strokeStyle = this.color(pinned ? 'var(--color-chart-inspection-accent)' : mark.fill);
          ctx.stroke();
        } finally {
          ctx.restore();
        }
      } else if (mark.kind === 'rect' && value.interval)
        this.entityOutline(
          ctx,
          {
            ...mark,
            startClipped: value.interval?.startClipped,
            endClipped: value.interval?.endClipped
          },
          mark.fill
        );
      else this.outline(ctx, mark, pinned);
    }
  }
  private line(
    ctx: CanvasRenderingContext2D,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string
  ) {
    ctx.strokeStyle = this.color(color);
    const a = this.#scaleX,
      d = this.#scaleY,
      vertical = x1 === x2,
      scale = vertical ? a : d,
      weight = Math.max(1, Math.round(tokenRuleWidth * scale));
    x1 *= a;
    x2 *= a;
    y1 *= d;
    y2 *= d;
    const position = Math.round((vertical ? x1 : y1) - weight / 2) + weight / 2;
    if (vertical) x1 = x2 = position;
    else y1 = y2 = position;
    ctx.save();
    const dash = ctx.getLineDash();
    if (dash.length) ctx.setLineDash(dash.map((value) => value * (vertical ? d : a)));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.lineWidth = weight;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }
  private axes(ctx: CanvasRenderingContext2D) {
    const scene = this.model!,
      r = scene.rect;
    if (!r) return;
    ctx.fillStyle = this.color('var(--color-chart-label, var(--color-text-tertiary))');
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const tick of scene.yTicks) {
      if (scene.axisStyle !== 'minimal' && tick.position !== scene.baseline)
        this.line(
          ctx,
          r.x,
          tick.position,
          r.x + r.width,
          tick.position,
          'var(--color-chart-grid, var(--color-border-light))'
        );
      ctx.fillText(tick.label, r.x - 8, tick.position);
    }
    if (scene.baseline !== undefined)
      this.line(
        ctx,
        r.x,
        scene.baseline,
        r.x + r.width,
        scene.baseline,
        'var(--color-chart-baseline, var(--color-chart-axis))'
      );
    for (const tick of scene.xTicks) {
      if (scene.axisStyle !== 'minimal')
        this.line(
          ctx,
          tick.position,
          r.y + r.height,
          tick.position,
          r.y + r.height + 3,
          'var(--color-chart-baseline, var(--color-chart-axis))'
        );
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = this.color('var(--color-text-secondary)');
    if (scene.xTitle)
      ctx.fillText(
        scene.xTitle,
        r.x + r.width / 2,
        scene.height - Math.max(10, this.#fontSize / 2 + 2)
      );
    if (scene.yTitle) {
      ctx.save();
      try {
        ctx.translate(Math.max(14, this.#fontSize / 2 + 2), r.y + r.height / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(scene.yTitle, 0, 0);
      } finally {
        ctx.restore();
      }
    }
  }
  private frame() {
    const scene = this.model;
    if (this.disposed || !scene) return;
    const context = this.emphasisContext(),
      contextKey = JSON.stringify([
        context.key,
        context.series,
        context.key ? this.state.selectedKey : null
      ]);
    if (this.cache && (this.baseInvalid || contextKey !== this.cacheContext)) {
      this.#scaleX = this.cache.scaleX;
      this.#scaleY = this.cache.scaleY;
      this.cache.paint(this.#font, (ctx) => this.base(ctx));
      this.cacheContext = contextKey;
    }
    this.#scaleX = this.output.scaleX;
    this.#scaleY = this.output.scaleY;
    this.output.paint(this.#font, (ctx) => {
      const r = scene.rect,
        domain = scene.time?.domain;
      const value =
        (this.state.inspectionKey ?? this.state.linkedInspectionKey) && scene.interactive !== false
          ? scene.interactionByKey.get(
              (this.state.inspectionKey ?? this.state.linkedInspectionKey)!
            )
          : null;
      const inspectionSurface = this.state.inspectionPinned
        ? 'var(--color-chart-inspection-pinned, var(--color-surface-pressed))'
        : 'var(--color-chart-inspection-hover, var(--color-surface-hover))';
      const selected =
        this.state.selectedKey && scene.interactive !== false
          ? scene.interactionByKey.get(this.state.selectedKey)
          : null;
      // Background state is painted before the static scene; never cover labels/fills.
      this.clipped(ctx, () => {
        if (r && selected?.band && selected.key !== value?.key) {
          ctx.fillStyle = this.color('var(--color-chart-inspection-pinned)');
          ctx.fillRect(selected.band.x, r.y, selected.band.width, r.height);
        }
        if (r && domain && this.state.range && domain.start < domain.end) {
          const x = (time: number) =>
            r.x + ((time - domain.start) / (domain.end - domain.start)) * r.width;
          ctx.globalAlpha = tokenRangeOpacity;
          ctx.fillStyle = this.color('var(--color-text-brand)');
          ctx.fillRect(
            x(this.state.range.start),
            r.y,
            x(this.state.range.end) - x(this.state.range.start),
            r.height
          );
          ctx.globalAlpha = 1;
        }
        if (r && value && scene.hitMode !== 'axis' && value.band) {
          ctx.fillStyle = this.color(inspectionSurface);
          ctx.fillRect(value.band.x, r.y, value.band.width, r.height);
        }
        if (r && value?.interval) {
          const interval = value.interval;
          if (this.state.inspectionPinned) {
            ctx.setLineDash(tokenDashGuide as number[]);
            const guide = 'var(--color-chart-inspection-guide, var(--color-chart-guide))';
            if (!interval.startClipped)
              this.line(ctx, interval.x, r.y, interval.x, r.y + r.height, guide);
            if (!interval.endClipped && interval.width > 0)
              this.line(
                ctx,
                interval.x + interval.width,
                r.y,
                interval.x + interval.width,
                r.y + r.height,
                guide
              );
            ctx.setLineDash([]);
          }
        }
        if (selected?.crosshair && selected.key !== value?.key) {
          ctx.fillStyle = this.color('var(--color-chart-inspection-pinned)');
          for (const band of [selected.crosshair.row, selected.crosshair.col]) {
            if (band.width > 0 && band.height > 0) {
              this.rectPath(ctx, band.x, band.y, band.width, band.height, 3);
              ctx.fill();
            }
          }
        }
        if (value?.crosshair) {
          ctx.fillStyle = this.color(inspectionSurface);
          for (const band of [value.crosshair.row, value.crosshair.col]) {
            if (band.width > 0 && band.height > 0) {
              this.rectPath(ctx, band.x, band.y, band.width, band.height, 3);
              ctx.fill();
            }
          }
        }
        if (value)
          for (const mark of this.targets.get(value.key) ?? [])
            if (mark.kind === 'rect' && mark.fill === 'transparent') {
              ctx.fillStyle = this.color(inspectionSurface);
              ctx.fillRect(mark.x, mark.y, mark.width, mark.height);
            }
      });
      if (this.cache) ctx.drawImage(this.cache.canvas, 0, 0, scene.width, scene.height);
      else this.base(ctx);
      const pill: AxisHighlightPill | null =
        r && value?.axisLabel && scene.height >= r.y + r.height + 28
          ? resolveAxisHighlightPill(
              value.axisLabel,
              value.anchor.x,
              r,
              (text) => ctx.measureText(text).width
            )
          : null;
      if (r && scene.xTicks.length) {
        const measure = (text: string) => ctx.measureText(text).width;
        ctx.save();
        ctx.fillStyle = this.color('var(--color-chart-label, var(--color-text-tertiary))');
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (const tick of scene.xTicks) {
          if (pill && xTickOverlapsPill(tick, pill, measure)) continue;
          ctx.fillText(tick.label, tick.labelPosition ?? tick.position, r.y + r.height + 17);
        }
        ctx.restore();
      }
      for (const label of scene.labels ?? []) this.mark(ctx, label);
      if (scene.partial && r && r.width >= 100) {
        ctx.save();
        ctx.font = this.#font;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = this.color('var(--color-text-tertiary)');
        ctx.fillText(ABSENCE_PARTIAL, r.x + r.width, r.y - 8);
        ctx.restore();
      }
      if (selected && selected.key !== value?.key)
        this.clipped(ctx, () => {
          if (scene.hitMode === 'item') this.targetOutline(ctx, selected, true);
          else if (r && scene.hitMode === 'axis')
            this.line(
              ctx,
              selected.anchor.x,
              r.y,
              selected.anchor.x,
              r.y + r.height,
              'var(--color-chart-inspection-accent)'
            );
        });
      const hover =
        scene.interactive !== false && scene.hitMode === 'item' && this.state.hoverKey
          ? scene.interactionByKey.get(this.state.hoverKey)
          : null;
      if (hover && hover.key !== value?.key)
        this.clipped(ctx, () => this.targetOutline(ctx, hover));
      if (r && selected && selected.key !== value?.key) {
        const left = selected.band?.x ?? selected.anchor.x - 6;
        const width = selected.band?.width ?? 12;
        ctx.fillStyle = this.color('var(--color-chart-inspection-accent)');
        ctx.fillRect(
          Math.max(r.x, left),
          r.y + r.height + 3,
          Math.max(0, Math.min(r.x + r.width, left + width) - Math.max(r.x, left)),
          2
        );
      }
      if (
        r &&
        !this.state.inspectionKey &&
        this.state.linkedCursor != null &&
        scene.interactive !== false
      ) {
        this.clipped(ctx, () => {
          ctx.setLineDash(tokenDashGuide as number[]);
          const x = r.x + this.state.linkedCursor! * r.width;
          this.line(
            ctx,
            x,
            r.y,
            x,
            r.y + r.height,
            'var(--color-chart-inspection-guide, var(--color-chart-guide))'
          );
          ctx.setLineDash([]);
        });
      }
      if (!value) return;
      // Bars are read as a whole column. A reading marks that column in the axis gutter;
      // framing each segment would turn a stack/group into a set of selected boxes.
      if (r && scene.hitMode === 'bar' && value.band) {
        const left = Math.max(r.x, value.band.x),
          right = Math.min(r.x + r.width, value.band.x + value.band.width),
          width = Math.min(16, Math.max(0, right - left)),
          y = r.y + r.height + 3,
          height = this.state.inspectionPinned ? 2 : 1;
        if (width > 0 && y + height <= scene.height) {
          ctx.fillStyle = this.color(
            'var(--color-chart-inspection-accent, var(--color-text-primary))'
          );
          ctx.fillRect((left + right - width) / 2, y, width, height);
        }
      }
      this.clipped(ctx, () => {
        if (r && scene.hitMode === 'bar' && value.bars) {
          for (const bar of value.bars) {
            if (this.state.inspectionSeries !== bar.series) continue;
            const paint = this.inspectionFill(bar.color);
            ctx.save();
            ctx.globalCompositeOperation = 'source-atop';
            ctx.fillStyle = paint;
            this.rectangle(ctx, bar);
            ctx.restore();
            // Foreground annotations must survive transient fill repainting.
            for (const mark of this.targets.get(value.key) ?? [])
              if (
                mark.kind === 'text' &&
                mark.x >= bar.x &&
                mark.x <= bar.x + bar.width &&
                mark.y >= bar.y &&
                mark.y <= bar.y + bar.height
              )
                this.mark(ctx, { ...mark, contrastAgainst: paint });
          }
        }
        if (r && scene.hitMode === 'axis' && value.sources.length > 0) {
          this.line(
            ctx,
            value.anchor.x,
            r.y,
            value.anchor.x,
            r.y + r.height,
            'var(--color-chart-inspection-guide, var(--color-chart-guide))'
          );
          ctx.setLineDash([]);
          for (const point of value.points) {
            const active = this.state.inspectionSeries === point.series;
            // Stacked boundaries can coincide at zero. One active dot keeps the reading unambiguous.
            if (point.baseY !== undefined && this.state.inspectionSeries && !active) continue;
            ctx.beginPath();
            ctx.arc(
              point.x,
              point.y,
              active ? tokenActiveSampleRadius : tokenSampleRadius,
              0,
              Math.PI * 2
            );
            ctx.fillStyle = this.color(active ? point.color : 'var(--color-surface)');
            ctx.fill();
            ctx.strokeStyle = this.color(point.color);
            ctx.lineWidth = tokenSampleStroke;
            ctx.stroke();
          }
        } else if (scene.hitMode !== 'bar') {
          if (value.peerKeys?.length) this.peerOutlines(ctx, value.peerKeys, value.key);
          this.targetOutline(ctx, value, this.state.inspectionPinned);
        }
      });
      if (r && pill) {
        ctx.fillStyle = this.color('var(--color-text-primary)');
        this.rectangle(ctx, { x: pill.left, y: r.y + r.height + 6, width: pill.width, height: 20 });
        ctx.fillStyle = this.color('var(--color-surface)');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          pill.label,
          pill.left + pill.width / 2,
          r.y + r.height + 16,
          Math.max(1, pill.width - 10)
        );
      }
    });
    this.frames++;
    this.baseInvalid = false;
    const { strategy, surfaces, backingBytes } = this.diagnostics;
    if (this.root.dataset.paintStrategy !== strategy) this.root.dataset.paintStrategy = strategy;
    const surfaceText = String(surfaces);
    if (this.root.dataset.surfaceCount !== surfaceText)
      this.root.dataset.surfaceCount = surfaceText;
    const bytesText = String(backingBytes);
    if (this.root.dataset.backingBytes !== bytesText) this.root.dataset.backingBytes = bytesText;
  }
  anchor(interaction: ChartInteraction<Source>) {
    return this.model?.interactionByKey.get(interaction.key)?.anchor ?? null;
  }
  focus(
    interaction: ChartInteraction<Source> | null,
    pinned = false,
    series: string | null = null,
    selectedKey: string | null = pinned ? (interaction?.key ?? null) : null,
    hoverKey: string | null = null
  ) {
    const key = interaction?.key ?? null;
    pinned = key !== null && pinned;
    if (
      key === this.state.inspectionKey &&
      pinned === this.state.inspectionPinned &&
      series === this.state.inspectionSeries &&
      selectedKey === this.state.selectedKey &&
      hoverKey === this.state.hoverKey
    )
      return;
    this.state = {
      ...this.state,
      inspectionKey: key,
      inspectionPinned: pinned,
      inspectionSeries: series,
      selectedKey,
      hoverKey
    };
    if (!this.pixelsDeferred) this.frame();
  }
  selection(range: TimeWindow | null) {
    if (range?.start === this.state.range?.start && range?.end === this.state.range?.end) return;
    this.state = { ...this.state, range: range && { ...range } };
    if (!this.pixelsDeferred) this.frame();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.pixelsDeferred = false;
    this.onBeforeExport = null;
    this.paths.clear();
    this.root.remove();
    this.decoration.replaceChildren();
    this.targets.clear();
    this.colors.clear();
    this.inspectionColors.clear();
    this.#style = null;
    this.#lastCenterKey = '';
    this.model = null;
    this.state = { inspectionKey: null, range: null };
    this.output.dispose();
    this.cache?.dispose();
    this.cache = null;
  }
}

/** Compatibility host for consumers that construct /canvas directly. */
export class CanvasRenderer<Source = ResultRow> extends CanvasPainter<Source> {
  #input: SceneInput<Source>;
  constructor(container: HTMLElement, decoration: HTMLElement, inspect: Inspect<Source>);
  constructor(
    container: HTMLElement,
    decoration: HTMLElement,
    inspect: Inspect<Source>,
    ...extra: unknown[]
  ) {
    if (extra.length) throw new TypeError('CanvasRenderer expects 3 arguments.');
    super(container, decoration);
    this.#input = new SceneInput(this.root, inspect, this.paths.hit);
  }
  override render(...args: Parameters<CanvasPainter<Source>['render']>) {
    super.render(...args);
    this.#input.update(this.model);
  }
  override dispose() {
    this.#input.dispose();
    super.dispose();
  }
}
