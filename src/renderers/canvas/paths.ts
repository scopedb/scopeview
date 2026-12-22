import type { PathHit } from '../../core/hit-test.js';
import type { SceneMark } from '../../core/scene.js';
import { dashSeries as tokenDashSeries } from '../../theme/visual-tokens.js';

let sharedHitContext: CanvasRenderingContext2D | null | undefined;
function getHitContext(): CanvasRenderingContext2D | null {
  if (sharedHitContext === undefined) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    sharedHitContext = canvas.getContext('2d');
  }
  return sharedHitContext;
}

/** Device-specific paths are shared by the painter and its optional hit adapter. */
export class CanvasPaths {
  #paths = new Map<string, Path2D>();
  clear() {
    this.#paths.clear();
  }
  path(mark: Extract<SceneMark, { kind: 'path' }>) {
    let path = this.#paths.get(mark.d);
    if (!path) {
      path = new Path2D(mark.d);
      this.#paths.set(mark.d, path);
    }
    return path;
  }
  readonly hit: PathHit = (mark, p) => {
    const ctx = getHitContext();
    if (!ctx) return false;
    const path = this.path(mark);
    ctx.lineWidth = mark.strokeWidth ?? 2;
    ctx.lineJoin = 'round';
    ctx.setLineDash(mark.dashed ? (tokenDashSeries as number[]) : []);
    return (
      (mark.fill !== 'none' && ctx.isPointInPath(path, p.x, p.y)) ||
      (!!mark.stroke && mark.stroke !== 'none' && ctx.isPointInStroke(path, p.x, p.y))
    );
  };
}
