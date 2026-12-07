import {
  tooltipGap as tokenTooltipGap,
  tooltipInset as tokenTooltipInset,
  tooltipOffsetY as tokenTooltipOffsetY
} from '../theme/visual-tokens.js';

export interface PlacementRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Fixed placement bounded to the chart container (intersected with viewport) when it fits. */
export function placeChartTooltip(
  anchor: { x: number; y: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  avoid?: PlacementRect,
  bounds?: PlacementRect
) {
  const edge = tokenTooltipInset,
    gap = tokenTooltipGap;
  const axisRange = (
    lo: number,
    hi: number,
    span: number,
    vpLimit: number
  ): readonly [number, number] => {
    const avail = hi - lo;
    if (avail >= span + edge * 2) return [lo + edge, hi - edge];
    if (avail >= span) return [lo, hi];
    return [edge, vpLimit - edge];
  };
  const [minX, maxX] = bounds
    ? axisRange(
        Math.max(0, bounds.x),
        Math.min(viewport.width, bounds.x + bounds.width),
        size.width,
        viewport.width
      )
    : ([edge, viewport.width - edge] as const);
  const [minY, maxY] = bounds
    ? axisRange(
        Math.max(0, bounds.y),
        Math.min(viewport.height, bounds.y + bounds.height),
        size.height,
        viewport.height
      )
    : ([edge, viewport.height - edge] as const);
  const clamp = (value: number, span: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(value, hi - span));
  if (avoid) {
    const right = avoid.x + avoid.width + gap,
      left = avoid.x - size.width - gap;
    const fitsRight = right + size.width <= maxX,
      fitsLeft = left >= minX;
    if (fitsRight || fitsLeft)
      return {
        left: fitsRight ? right : left,
        top: clamp(avoid.y, size.height, minY, maxY)
      };
    const below = avoid.y + avoid.height + gap,
      above = avoid.y - size.height - gap;
    const fitsBelow = below + size.height <= maxY,
      fitsAbove = above >= minY;
    if (fitsBelow || fitsAbove)
      return {
        left: clamp(avoid.x + avoid.width / 2 - size.width / 2, size.width, minX, maxX),
        top: clamp(fitsBelow ? below : above, size.height, minY, maxY)
      };
    const preferRight = maxX - (avoid.x + avoid.width) >= avoid.x - minX;
    return {
      left: clamp(preferRight ? right : left, size.width, minX, maxX),
      top: clamp(avoid.y, size.height, minY, maxY)
    };
  }
  const right = anchor.x + gap + size.width <= maxX,
    left = anchor.x - size.width - gap >= minX;
  const preferred = right
    ? anchor.x + gap
    : left
      ? anchor.x - size.width - gap
      : maxX - anchor.x >= anchor.x - minX
        ? anchor.x + gap
        : anchor.x - size.width - gap;
  let top = anchor.y - tokenTooltipOffsetY;
  // When neither side fits, move below/above the inspected point instead of covering it.
  if (!right && !left) {
    if (anchor.y + gap + size.height <= maxY) top = anchor.y + gap;
    else if (anchor.y - gap - size.height >= minY) top = anchor.y - gap - size.height;
    else if (anchor.y + gap + size.height <= viewport.height - edge)
      return { left: clamp(preferred, size.width, minX, maxX), top: anchor.y + gap };
    else if (anchor.y - gap - size.height >= edge)
      return {
        left: clamp(preferred, size.width, minX, maxX),
        top: anchor.y - gap - size.height
      };
  }
  return {
    left: clamp(preferred, size.width, minX, maxX),
    top: clamp(top, size.height, minY, maxY)
  };
}
