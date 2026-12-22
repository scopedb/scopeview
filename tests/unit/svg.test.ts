import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ChartScene } from '../../src/core/scene.js';
import { createApproxMeasureText, renderDocumentToSvg, renderSceneToSvg } from '../../src/svg.js';

const examples = new URL('../../examples/documents/', import.meta.url);
const example = (name: string) => JSON.parse(readFileSync(new URL(name, examples), 'utf8'));

/** Minimal XML well-formedness check: balanced tags and no raw markup characters in text. */
function wellFormed(svg: string): boolean {
  const stack: string[] = [];
  const tag = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/y;
  let i = 0;
  while (i < svg.length) {
    if (svg[i] === '<') {
      tag.lastIndex = i;
      const match = tag.exec(svg);
      if (!match) return false;
      if (match[1]) {
        if (stack.pop() !== match[2]) return false;
      } else if (!match[4]) stack.push(match[2]);
      i = tag.lastIndex;
    } else {
      const next = svg.indexOf('<', i);
      const text = svg.slice(i, next === -1 ? undefined : next);
      if (/[>"']|&(?!(?:amp|lt|gt|quot|apos);)/.test(text)) return false;
      i = next === -1 ? svg.length : next;
    }
  }
  return stack.length === 0;
}

function scene(partial: Partial<ChartScene<unknown>>): ChartScene<unknown> {
  return {
    width: 300,
    height: 200,
    rect: { x: 40, y: 10, width: 250, height: 150 },
    marks: [],
    xTicks: [],
    yTicks: [],
    hitMode: 'item',
    interactions: [],
    interactionByKey: new Map(),
    ariaLabel: 'Test scene',
    ...partial
  };
}

const relativeLuminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [relativeLuminance(a), relativeLuminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe('createApproxMeasureText', () => {
  it('estimates glyph classes from the font size', () => {
    const measure = createApproxMeasureText(10);
    expect(measure.fontSize).toBe(10);
    expect(measure('0123456789')).toBeCloseTo(60);
    expect(measure('il.')).toBeCloseTo(9);
    expect(measure('mW%')).toBeCloseTo(25.8);
    expect(measure('AB')).toBeCloseTo(13.6);
    expect(measure('ab')).toBeCloseTo(11.2);
    expect(measure('数据ｱ')).toBeCloseTo(30);
    expect(createApproxMeasureText()('0')).toBeCloseTo(6.6);
    expect(() => createApproxMeasureText(0)).toThrow(TypeError);
  });
});

describe('renderDocumentToSvg', () => {
  const files = readdirSync(examples).filter((file) => file.endsWith('.json'));

  it.each(files)('renders %s as standalone SVG in light and dark modes', (file) => {
    const document = example(file);
    for (const theme of ['light', 'dark'] as const) {
      const svg = renderDocumentToSvg(document, { theme, width: 480, height: 260 });
      expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
      expect(svg).toContain('width="480" height="260" viewBox="0 0 480 260"');
      expect(svg).toContain('role="img"');
      expect(wellFormed(svg)).toBe(true);
      expect(svg).not.toMatch(/var\(|light-dark|color-mix|NaN|undefined/);
      expect(svg).toContain(
        `<rect class="background" width="480" height="260" fill="${theme === 'dark' ? '#1a2029' : '#ffffff'}"/>`
      );
    }
  });

  it('respects miniature sizes and reserves header space inside the requested height', () => {
    const doc = example('line.json');
    const mini = { width: 112, height: 35, axes: 'none' } as const;
    const size = 'width="112" height="35" viewBox="0 0 112 35"';
    expect(renderDocumentToSvg(doc, mini)).toContain(size);
    expect(renderSceneToSvg(scene({ width: 112, height: 35 }))).toContain(size);
    expect(renderDocumentToSvg(example('big-number.json'), mini)).toContain(size);
    expect(renderDocumentToSvg(doc)).toContain('width="640" height="240"');
    const titled = { ...doc, title: 'Requests', description: undefined };
    expect(renderDocumentToSvg(titled, { ...mini, height: 65, includeHeader: true })).toContain(
      'height="65"'
    );
    expect(() => renderDocumentToSvg(titled, { ...mini, includeHeader: true })).toThrow(RangeError);
  });

  it('is deterministic', () => {
    const document = example('line.json');
    expect(renderDocumentToSvg(document)).toBe(renderDocumentToSvg(example('line.json')));
  });

  it('renders big numbers as a semantic KPI card', () => {
    const svg = renderDocumentToSvg(
      {
        version: 1,
        title: 'Throughput',
        data: {
          fields: [
            { name: 'requests', data_type: 'number' },
            { name: 'latency', data_type: 'number' }
          ],
          rows: [['-1234567', '1500000']]
        },
        spec: { visualization: 'big-number', encoding: { values: ['requests', 'latency'] } },
        options: { values: [{ field: 'latency', divisor: '1000000', unit: 'ms', decimals: 1 }] }
      },
      { includeHeader: true }
    );
    expect(wellFormed(svg)).toBe(true);
    expect(svg).toContain('aria-label="requests: −1,234,567"');
    expect(svg).toContain('>1.5 ms</text>');
    expect(svg).toContain('>Throughput</text>');
    expect(svg).not.toContain('clip-path');
  });

  it('escapes document text to prevent SVG injection', () => {
    const attack = `</title><script>alert("x")</script>'&`;
    const svg = renderDocumentToSvg(
      {
        version: 1,
        title: attack,
        description: attack,
        data: {
          fields: [
            { name: attack, data_type: 'string' },
            { name: 'n', data_type: 'number' }
          ],
          rows: [
            [attack, '3'],
            ['b', '4']
          ]
        },
        spec: { visualization: 'bar', encoding: { x: attack, y: ['n'] } }
      },
      { includeHeader: true }
    );
    expect(svg).not.toContain('<script');
    expect(svg).toContain(
      '&lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&apos;&amp;'
    );
    expect(wellFormed(svg)).toBe(true);
  });

  it('applies theme overrides', () => {
    const svg = renderDocumentToSvg(example('bar.json'), {
      theme: {
        mode: 'dark',
        palette: ['#123456'],
        colors: { surface: '#fafafa', text: '#101010' },
        fontFamily: 'Example Sans, sans-serif',
        fontSize: 26
      }
    });
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain('class="background" width="640" height="240" fill="#fafafa"');
    expect(svg).toContain('font-family="Example Sans, sans-serif" font-size="22"');
    expect(() => renderDocumentToSvg(example('bar.json'), { theme: 'sepia' as never })).toThrow();
  });

  it('keeps the requested size when a header is included', () => {
    const svg = renderDocumentToSvg(example('trace.json'), { includeHeader: true, height: 300 });
    expect(svg).toContain('height="300"');
    expect(svg).toContain('<g transform="translate(0 ');
    expect(svg).toContain('>Synthetic request trace</text>');
  });

  it('validates input', () => {
    expect(() => renderDocumentToSvg({ version: 1, kind: 'map' })).toThrow();
    expect(() => renderDocumentToSvg(example('line.json'), { width: -1 })).toThrow(TypeError);
  });
});

describe('renderSceneToSvg', () => {
  it('paints layers in Canvas order with clipping, hatching and gradients', () => {
    const svg = renderSceneToSvg(
      scene({
        clipRect: { x: 40, y: 10, width: 250, height: 150 },
        yTicks: [
          { position: 160, label: '0' },
          { position: 85, label: '50' }
        ],
        xTicks: [{ position: 60, label: 'Jan' }],
        baseline: 160,
        xTitle: 'time',
        yTitle: 'value',
        partial: { x: 250, y: 10, width: 40, height: 150 },
        gaps: [
          { key: 'g', x: 100, y: 10, width: 60, height: 150, start: 0, end: 1, label: 'Missing' },
          {
            key: 'o',
            x: 170,
            y: 10,
            width: 10,
            height: 150,
            start: 1,
            end: 2,
            label: 'Omitted',
            omitted: true
          }
        ],
        marks: [
          {
            kind: 'path',
            d: 'M40 100L290 20',
            fill: 'none',
            stroke: 'var(--color-chart-series-1-line)',
            dashed: true
          },
          {
            kind: 'rect',
            x: 50,
            y: 170,
            width: 100,
            height: 8,
            fill: 'none',
            gradient: ['var(--color-chart-heatmap-seq-low)', 'var(--color-chart-heatmap-seq-high)']
          },
          { kind: 'rect', x: 60, y: 60, width: 20, height: 20, fill: '#222222', hatch: true },
          { kind: 'circle', x: 70, y: 70, radius: 3, fill: 'var(--color-chart-series-2)' }
        ],
        labels: [{ kind: 'text', x: 70, y: 70, text: 'label', fill: 'var(--color-text-primary)' }],
        annotations: [
          {
            key: 'a',
            x: 120,
            y: 50,
            kind: 'line',
            time: 0,
            label: 'Deploy',
            color: 'var(--color-chart-annotation)'
          }
        ]
      }),
      { title: 'Layers' }
    );
    expect(wellFormed(svg)).toBe(true);
    const order = [
      'class="background"',
      '<defs>',
      'class="axes"',
      'class="absence"',
      'stroke-dasharray="5 4"',
      'class="labels"',
      '>Deploy</text>'
    ].map((needle) => svg.indexOf(needle));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(svg).toMatch(/<clipPath id="(sv\w+)-clip"><rect x="40" y="10" width="250" height="150"/);
    expect(svg).toMatch(/<pattern id="sv\w+-hatch-0" patternUnits="userSpaceOnUse"/);
    expect(svg).toMatch(/<linearGradient id="sv\w+-gradient-0" gradientUnits="userSpaceOnUse"/);
    expect(svg).toContain('<stop offset="0" stop-color="#dfeefc"/>');
    // Hatch on a dark fill uses light ink.
    expect(svg).toContain('stroke="#ffffff" stroke-opacity="0.17"');
    // color-mix(in srgb, text-primary 22%, transparent) resolves with premultiplied alpha.
    expect(svg).toContain('stroke="#000000" stroke-opacity="0.22"');
    expect(svg).toContain('>Partial data</text>');
    expect(svg).toContain('transform="translate(14 85) rotate(-90)"');
    // Pixel-snapped one-pixel gridline.
    expect(svg).toContain('y1="85.5"');
  });

  it('chooses WCAG-compliant text ink against fills', () => {
    for (const background of ['#17212e', '#f6f8fb', '#418be6', '#cd9728', '#7f88e6']) {
      for (const theme of ['light', 'dark'] as const) {
        const svg = renderSceneToSvg(
          scene({
            marks: [
              {
                kind: 'text',
                x: 50,
                y: 50,
                text: 'span',
                fill: 'var(--color-chart-entity-label-dark)',
                contrastAgainst: background,
                contrastInks: [
                  'var(--color-chart-entity-label-dark)',
                  'var(--color-chart-entity-label-light)'
                ]
              }
            ]
          }),
          { theme }
        );
        const ink = /<text[^>]* fill="(#[\da-f]{6})"[^>]*>span</.exec(svg)?.[1];
        expect(ink, `${background} ${theme}`).toBeDefined();
        expect(contrast(ink!, background)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('omits the background and rejects invalid scenes', () => {
    expect(renderSceneToSvg(scene({}), { includeBackground: false })).not.toContain('background');
    expect(() => renderSceneToSvg(scene({ width: 0 }))).toThrow();
  });
});

describe('DOM independence', () => {
  it('does not reference browser globals', () => {
    for (const file of ['../../src/svg.ts', '../../src/infer.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).not.toMatch(
        /\b(?:window|globalThis\.document|HTMLElement|HTMLCanvasElement|OffscreenCanvas|getComputedStyle)\b|\bdocument\.(?:create|query|body)/
      );
    }
    expect(typeof globalThis.document).toBe('undefined');
  });
});
