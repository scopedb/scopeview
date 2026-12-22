import { SceneHitIndex, type PathHit } from '../core/hit-test.js';
import type { ChartScene, Inspect, Position } from '../core/scene.js';

function scenePosition(
  root: HTMLElement | SVGSVGElement,
  scene: ChartScene<unknown>,
  event: MouseEvent
): Position {
  const bounds = root.getBoundingClientRect();
  return {
    x: ((event.clientX - bounds.left) * scene.width) / bounds.width,
    y: ((event.clientY - bounds.top) * scene.height) / bounds.height
  };
}

/** All browser painters use the same CSS-pixel targets, including exact path hits. */
export class SceneInput<Source> {
  #index: SceneHitIndex<Source> | null = null;
  get scene() {
    return this.#index?.scene ?? null;
  }
  #events = new AbortController();
  constructor(
    private root: HTMLElement | SVGSVGElement,
    private inspect: Inspect<Source>,
    private pathHit?: PathHit
  ) {
    const signal = this.#events.signal;
    root.addEventListener('pointermove', (event) => this.pointer(event as PointerEvent, false), {
      signal
    });
    root.addEventListener('click', (event) => this.pointer(event as MouseEvent, true), { signal });
    root.addEventListener(
      'pointerleave',
      () => {
        this.cursor(false);
        this.inspect(null, null, false);
      },
      { signal }
    );
  }
  update(scene: ChartScene<Source> | null) {
    if (this.scene === scene) return;
    this.#index = scene ? new SceneHitIndex(scene) : null;
    this.cursor(false);
  }
  private cursor(hit: boolean) {
    const cursor =
      !this.scene || this.scene.interactive === false
        ? ''
        : this.scene.hitMode === 'item'
          ? hit
            ? 'pointer'
            : 'default'
          : 'crosshair';
    if (this.root.style.cursor !== cursor) this.root.style.cursor = cursor;
  }
  private pointer(event: MouseEvent, pin: boolean) {
    const index = this.#index;
    if (!index || index.scene.interactive === false) return;
    const position = scenePosition(this.root, index.scene, event);
    const { target, series, neighbors } = index.pick(position, this.pathHit);
    this.cursor(target !== null);
    this.inspect(target, position, pin, series, neighbors);
  }
  dispose() {
    this.#events.abort();
    this.#index = null;
  }
}
