// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createD3SvgBackend, d3CanvasBackend, d3SvgBackend, isD3Backend } from '../d3';
import { isVectorDevice, type VectorDevice, type VectorScene } from '../engine/vector';
import { RectMark } from '../marks/rect-mark';
import { ArcMark, arcD } from '../marks/arc-mark';
import { LineMark } from '../marks/path-mark';
import { hlFade, hlMatch, nodesToString, type SvgNode } from '../svg/nodes';

const rect = (key: string, x: number, extra: Partial<SvgNode> = {}): SvgNode => ({ key, tag: 'path', attrs: { d: `M${x},0h10v10h-10Z`, fill: 'rgb(255,0,0)' }, ...extra });
const scene = (plot: SvgNode[], extra: Partial<VectorScene> = {}): VectorScene => ({ width: 200, height: 100, dpr: 1, back: [], plot, plotClip: { x: 0, y: 0, width: 200, height: 100 }, front: [], ...extra });
const instant = { duration: 0, easing: 'linear' as const, stagger: 0 };

describe('D3 backends', () => {
  it('create vector devices that refuse GPU work', async () => {
    for (const b of [d3SvgBackend, d3CanvasBackend]) {
      expect(isD3Backend(b.type)).toBe(true);
      expect(b.isSupported()).toBe(true);
      const d = await b.createDevice();
      expect(d.type).toBe(b.type);
      expect(isVectorDevice(d)).toBe(true);
      expect(() => d.createPipeline({} as never)).toThrow(/needs WebGPU or WebGL2/);
    }
    expect(isD3Backend('webgpu')).toBe(false);
  });

  it('joins nodes to SVG elements by key (enter, update, exit, order)', async () => {
    const d = (await d3SvgBackend.createDevice()) as VectorDevice;
    const r = d.createVectorRenderer();
    const svg = r.element as SVGSVGElement;
    r.render(scene([rect('a', 0), rect('b', 20)]));
    const plot = svg.querySelector('.rgl-layer-plot')!;
    const [a1, b1] = [...plot.children];
    expect(plot.children.length).toBe(2);
    expect(plot.getAttribute('clip-path')).toMatch(/^url\(#rgl-d3-/);

    // Update: b moves and gains an opacity, c enters before it, a exits.
    r.render(scene([rect('c', 40), { ...rect('b', 25), attrs: { ...rect('b', 25).attrs, opacity: 0.3 } }]));
    const [c2, b2] = [...plot.children];
    expect(plot.children.length).toBe(2);
    expect(b2).toBe(b1); // same element kept for the same key
    expect(c2).not.toBe(a1);
    expect(b2.getAttribute('d')).toBe('M25,0h10v10h-10Z');
    expect(b2.getAttribute('opacity')).toBe('0.3');

    // Attributes a node no longer has are removed.
    r.render(scene([rect('c', 40), rect('b', 25)]));
    expect(plot.children[1].hasAttribute('opacity')).toBe(false);
  });

  it('writes gradients and per-node clips into defs, and drops them when unused', async () => {
    const d = (await d3SvgBackend.createDevice()) as VectorDevice;
    const r = d.createVectorRenderer();
    const svg = r.element as SVGSVGElement;
    const gradient = { id: 'g1', x1: 0, y1: 0, x2: 0, y2: 100, stops: [{ offset: 0, color: 'rgb(0,0,255)', opacity: 1 }, { offset: 1, color: 'rgb(0,0,255)', opacity: 0 }] };
    r.render(scene([{ ...rect('area', 0), attrs: { d: 'M0,0L10,10Z', fill: 'url(#g1)' }, gradient, clip: { x0: 0, x1: 50, y0: -1e9, y1: 1e9 } }]));
    expect(svg.querySelectorAll('linearGradient#g1 stop').length).toBe(2);
    const clipped = svg.querySelector('.rgl-layer-plot path')!;
    const id = /url\(#(.+)\)/.exec(clipped.getAttribute('clip-path')!)![1];
    expect(svg.querySelector(`clipPath#${id} rect`)!.getAttribute('width')).toBe('50');
    r.render(scene([]));
    expect(svg.querySelector('linearGradient')).toBeNull();
    expect(svg.querySelector('clipPath.rgl-node-clip')).toBeNull();
  });

  it('re-binds in place when keys are unchanged, writing only changed attributes', async () => {
    const d = (await d3SvgBackend.createDevice()) as VectorDevice;
    const r = d.createVectorRenderer();
    const nodes = [rect('a', 0), rect('b', 20)];
    r.render(scene(nodes));
    const plot = (r.element as SVGSVGElement).querySelector('.rgl-layer-plot')!;
    const [a, b] = [...plot.children];
    const writes: string[] = [];
    for (const el of [a, b]) {
      const set = el.setAttribute.bind(el);
      el.setAttribute = (n: string, v: string) => {
        writes.push(n);
        set(n, v);
      };
    }
    // Same node objects: nothing is written.
    r.render(scene(nodes));
    expect(writes).toEqual([]);
    // One attribute changes on one node: one write.
    r.render(scene([nodes[0], { ...nodes[1], attrs: { ...nodes[1].attrs, fill: 'rgb(0,0,0)' } }]));
    expect(writes).toEqual(['fill']);
    expect([...plot.children]).toEqual([a, b]);
  });

  it('shares one clipPath between nodes with the same clip rectangle', async () => {
    const d = (await d3SvgBackend.createDevice()) as VectorDevice;
    const r = d.createVectorRenderer();
    const clip = { x0: 0, x1: 80, y0: -20, y1: 120 };
    r.render(scene([rect('l1', 0, { clip }), rect('l2', 10, { clip }), rect('l3', 20, { clip: { ...clip, x1: 40 } })]));
    const svg = r.element as SVGSVGElement;
    expect(svg.querySelectorAll('clipPath.rgl-node-clip').length).toBe(2);
    const refs = [...svg.querySelectorAll('.rgl-layer-plot path')].map((p) => p.getAttribute('clip-path'));
    expect(refs[0]).toBe(refs[1]);
    expect(refs[2]).not.toBe(refs[0]);
  });

  it('draws the text layer as SVG unless asked to keep canvas text', async () => {
    const r = ((await d3SvgBackend.createDevice()) as VectorDevice).createVectorRenderer();
    expect(typeof r.renderText).toBe('function');
    r.renderText!('<text x="1" y="2">Jan</text>');
    const layer = (r.element as SVGSVGElement).querySelector('.rgl-layer-text')!;
    expect(layer.getAttribute('pointer-events')).toBe('none');
    expect(layer.querySelector('text')!.textContent).toBe('Jan');
    // Unchanged markup is not re-parsed.
    const node = layer.firstChild;
    r.renderText!('<text x="1" y="2">Jan</text>');
    expect(layer.firstChild).toBe(node);
    const canvasText = ((await createD3SvgBackend({ text: 'canvas' }).createDevice()) as VectorDevice).createVectorRenderer();
    expect(canvasText.renderText).toBeUndefined();
    expect((canvasText.element as SVGSVGElement).querySelector('.rgl-layer-text')).toBeNull();
  });

  it('keeps duplicate keys apart', async () => {
    const d = (await d3SvgBackend.createDevice()) as VectorDevice;
    const r = d.createVectorRenderer();
    r.render(scene([rect('x', 0), rect('x', 20)]));
    expect((r.element as SVGSVGElement).querySelectorAll('.rgl-layer-plot path').length).toBe(2);
  });
});

describe('vector nodes from marks', () => {
  const device = {} as never;

  it('fade and lift highlighted items like the shaders', () => {
    const m = new RectMark(device);
    m.style = { strokeColor: [0, 0, 0, 0], strokeWidth: 0, hoverGrow: 2 };
    const v = (x: number) => ({ x, y: 0, width: 10, height: 10, color: [1, 0, 0, 1] as [number, number, number, number], radius: 0, corners: 0 });
    m.update(
      [
        { key: 'a', seriesIndex: 0, dataIndex: 0, value: v(0) },
        { key: 'b', seriesIndex: 0, dataIndex: 1, value: v(20) },
      ],
      instant,
      0,
    );
    const nodes = m.svgNodes(0, [0, 1, 0.3, 1]);
    expect(nodes.map((n) => n.key)).toEqual([`${m.markId}:a`, `${m.markId}:b`]);
    expect(nodes[0].attrs.opacity).toBe(0.3);
    expect(nodes[1].attrs.opacity).toBeUndefined();
    // The highlighted bar grows by hoverGrow on each side.
    expect(nodes[1].attrs.d).toMatch(/^M18,-2/);
    expect(hlMatch([0, -1, 0.3, 1], 0, 5)).toBe(true);
    expect(hlFade([0, -1, 0.3, 0], 1, 5)).toBe(1);
  });

  it('drop finished exits only when rendering live', () => {
    const m = new RectMark(device);
    const v = { x: 0, y: 0, width: 10, height: 10, color: [1, 0, 0, 1] as [number, number, number, number], radius: 0, corners: 0 };
    m.update([{ key: 'a', seriesIndex: 0, dataIndex: 0, value: v, exit: { ...v, color: [1, 0, 0, 0.5] } }], instant, 0);
    m.update([], { duration: 100, easing: 'linear', stagger: 0 }, 0);
    expect(m.svgNodes(50).length).toBe(1); // exiting, still visible
    expect(m.svgNodes(500).length).toBe(1); // export: exit state kept
    expect(m.svgNodes(500, undefined, true).length).toBe(0); // live: settled and removed
  });

  it('reuse settled nodes until the highlight changes them', () => {
    const m = new RectMark(device);
    const v = { x: 0, y: 0, width: 10, height: 10, color: [1, 0, 0, 1] as [number, number, number, number], radius: 0, corners: 0 };
    m.update([{ key: 'a', seriesIndex: 0, dataIndex: 0, value: v }], instant, 0);
    const first = m.svgNodes(0)[0];
    expect(m.svgNodes(10)[0]).toBe(first);
    const faded = m.svgNodes(10, [1, -1, 0.3, 1])[0];
    expect(faded).not.toBe(first);
    expect(faded.attrs.opacity).toBe(0.3);
  });

  it('draw arcs with d3-shape: rounded corners and a constant padding gap', () => {
    const m = new ArcMark(device);
    m.padding = 4;
    m.cornerRadius = 6;
    m.update([{ key: 's', seriesIndex: 0, dataIndex: 0, value: { cx: 50, cy: 50, innerRadius: 20, outerRadius: 40, startAngle: 0, endAngle: Math.PI / 2, color: [0, 0, 1, 1] } }], instant, 0);
    const d = String(m.svgNodes(0)[0].attrs.d);
    expect(d).toBe(arcD(50, 50, 20, 40, 0, Math.PI / 2, 4, 6));
    expect(d).toMatch(/A6,6/);
    // Hover lift grows the outer radius only.
    expect(String(m.svgNodes(0, [0, 0, 1, 1])[0].attrs.d)).toContain('A46,46');
  });

  it('serialize to the same markup as the vector export', () => {
    const l = new LineMark(device);
    l.style = { color: [0, 0, 1, 1], width: 2, dash: [4, 2], alternateDash: [], opacity: 1 };
    l.update(
      [
        { key: 'a', x: 0, y: 0 },
        { key: 'b', x: 10, y: 10 },
      ],
      instant,
      0,
    );
    expect(l.toSvg(0)).toBe(nodesToString(l.svgNodes(0)));
    expect(l.toSvg(0)).toContain('stroke-dasharray="4 2"');
  });
});

describe('typed-array scatter vector output', () => {
  it('draws only written points, with their own colors, thinned to 20k', async () => {
    const { renderToSVGString } = await import('../svg/ssr');
    const { scatterSeries } = await import('../series/scatter');
    const n = 30000;
    const data = Array.from({ length: n }, (_, i) => ({ x: (i % 300) + 1, y: i % 7 === 0 ? null : (i % 97) + 1, colorValue: i % 5 }));
    const svg = renderToSVGString({ series: [{ type: 'scatter', data, colorScale: 'viridis' } as never] }, { series: [scatterSeries], width: 400, height: 300 });
    const circles = svg.match(/<circle [^>]*>/g) ?? [];
    expect(circles.length).toBeGreaterThan(1000);
    expect(circles.length).toBeLessThanOrEqual(20000);
    // Rows with y = null are skipped: nothing is drawn at the unused origin slots.
    expect(circles.some((c) => /cx="0" cy="0"/.test(c))).toBe(false);
    // Color-scaled points keep their individual colors.
    expect(new Set(circles.map((c) => /fill="([^"]+)"/.exec(c)![1])).size).toBeGreaterThan(1);
  });
});
