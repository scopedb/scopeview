import type { QuantityDisplay } from '../data/semantics.js';
import { DEFAULT_LOCALE } from '../data/number-format.js';
import {
  buildSparklineGeometry,
  DEFAULT_SPARKLINE_COLOR,
  sparklineAriaLabel,
  type SparklineSpec
} from '../data/sparkline.js';
import { sparklineDotRadius, sparklineStrokeWidth } from '../theme/visual-tokens.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgNode<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

/** Render a SparklineSpec as an inline accessible SVG using the shared sparkline geometry. */
export function renderSparklineSvg(
  sparkline: SparklineSpec,
  display?: Omit<QuantityDisplay, 'field'>,
  locale = DEFAULT_LOCALE
): SVGSVGElement {
  const geometry = buildSparklineGeometry(sparkline.values, { endpointDot: sparkline.endpointDot });
  const stroke = sparkline.color ?? DEFAULT_SPARKLINE_COLOR;
  const svg = svgNode('svg', {
    class: 'value-sparkline',
    width: geometry.width,
    height: geometry.height,
    viewBox: `0 0 ${geometry.width} ${geometry.height}`,
    role: 'img',
    'aria-label': sparklineAriaLabel(sparkline, geometry, display, locale)
  });
  if (geometry.empty) {
    svg.dataset.empty = 'true';
    svg.append(svgNode('line', { class: 'value-sparkline-empty', ...geometry.emptyLine }));
    return svg;
  }
  if (geometry.path)
    svg.append(
      svgNode('path', {
        d: geometry.path,
        fill: 'none',
        stroke,
        'stroke-width': sparklineStrokeWidth,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      })
    );
  for (const dot of geometry.dots)
    svg.append(svgNode('circle', { cx: dot.x, cy: dot.y, r: sparklineDotRadius, fill: stroke }));
  return svg;
}
