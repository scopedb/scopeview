import {
  defineTheme,
  sameTheme,
  themeMode,
  themeProperties,
  type ChartTheme
} from '../theme/config.js';
import { node } from '../ui/dom.js';
export type { ChartTheme, ThemeConfig, ThemeMode } from '../theme/config.js';
export interface ChartView {
  /** Invalid input throws before replacing the current view. */
  update(document: unknown): void;
  refresh(): void;
  theme: ChartTheme;
  dispose(): void;
}
/** Report updates may need to download a different metric layout. */
export interface ReportView extends ChartView {
  update(document: unknown): Promise<void>;
}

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

/** Shared token inheritance and owned DOM, without a Canvas or interaction dependency. */
export class ViewHost {
  readonly element = node('div', 'scopeview-view');
  readonly root = this.element.attachShadow({ mode: 'open' });
  readonly events = new AbortController();
  disposed = false;
  repaint = () => {};
  #theme: ChartTheme = 'light';
  #themeInitialized = false;
  #tokens: readonly string[];
  #applied = new Map<string, string>();

  constructor(
    private host: HTMLElement,
    styles: string,
    tokens: string,
    theme: ChartTheme = 'light'
  ) {
    this.root.append(node('style', '', tokens + styles));
    this.#tokens = parseTokenNames(tokens);
    this.theme = theme;
    host.append(this.element);
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener(
      'change',
      () => {
        if (this.disposed) return;
        const changed = this.#syncTokens();
        if (changed || themeMode(this.#theme) === 'system') this.repaint();
      },
      { signal: this.events.signal }
    );
    window.matchMedia('(forced-colors: active)').addEventListener(
      'change',
      () => {
        if (this.disposed) return;
        this.#syncTokens();
        this.repaint();
      },
      { signal: this.events.signal }
    );
    window.addEventListener(
      'resize',
      () => {
        if (this.disposed) return;
        if (this.#syncTokens()) this.repaint();
      },
      { signal: this.events.signal }
    );
  }
  get theme() {
    return this.#theme;
  }
  set theme(value: ChartTheme) {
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
    const computed = getComputedStyle(this.host);
    const ownSize = typeof this.#theme !== 'string' && this.#theme.fontSize !== undefined;
    const next = new Map<string, string>();
    for (let i = 0; i < this.#tokens.length; i++) {
      const name = this.#tokens[i];
      if (ownSize && name.includes('font-size')) continue;
      const value = computed.getPropertyValue(name);
      if (value) next.set(name, value);
    }
    // Explicit fields override copied host tokens. Replacing a theme restores inheritance.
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
  refresh() {
    if (this.disposed) return;
    this.#syncTokens();
    this.repaint();
  }
  assertActive() {
    if (this.disposed) throw new Error('This chart has been disposed.');
  }
  dispose() {
    this.disposed = true;
    this.#applied.clear();
    this.events.abort();
    this.element.remove();
  }
}
