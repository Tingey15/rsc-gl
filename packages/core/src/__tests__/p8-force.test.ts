// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Chart } from '../chart/chart';
import { d3SvgBackend } from '../d3';
import { getFormatter } from '../format/format';
import { ForceSimulation, QuadTree, forceDragPlugin, forceGraph, forceRendererOf, forceSeries, lcg, manyBodyBarnesHut, manyBodyExact, type ForceLink, type ForceNode, type ForceSeriesOptions } from '../series/force';
import type { NormalizeContext } from '../series/types';
import { renderToSVGString } from '../svg/ssr';
import type { ChartOptions } from '../types';

const f = getFormatter('en-US');

const nctx = (hidden: string[] = []): NormalizeContext => {
  let i = 0;
  let c = 0;
  return {
    axisData: () => undefined,
    nextColor: () => ['#3b6fe0', '#e8743b', '#19a979', '#945ecf'][c++ % 4],
    scheme: 'light',
    nextIndex: () => i++,
    isHidden: (id) => hidden.includes(id),
  };
};

/** A random graph: a spanning tree plus extra links, deterministic. */
function randomGraph(n: number, extra: number, seed = 7): { nodes: ForceNode[]; links: ForceLink[] } {
  const r = lcg(seed);
  const nodes: ForceNode[] = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, group: `g${i % 4}`, value: 1 + Math.floor(r() * 20) }));
  const links: ForceLink[] = [];
  for (let i = 1; i < n; i++) links.push({ source: `n${i}`, target: `n${Math.floor(r() * i)}`, value: 1 + Math.floor(r() * 5) });
  for (let k = 0; k < extra; k++) links.push({ source: `n${Math.floor(r() * n)}`, target: `n${Math.floor(r() * n)}` });
  return { nodes, links };
}

function simOf(g: { nodes: ForceNode[]; links: ForceLink[] }, o: ForceSeriesOptions | Record<string, unknown> = {}) {
  const graph = forceGraph(g);
  return new ForceSimulation(graph.nodes.length, graph.source, graph.target, o, new Float64Array(graph.nodes.length).fill(5));
}

describe('force simulation', () => {
  it('is deterministic for a seed', () => {
    const g = randomGraph(120, 40);
    const a = simOf(g, { seed: 3 });
    const b = simOf(g, { seed: 3 });
    const c = simOf(g, { seed: 4 });
    a.run();
    b.run();
    c.run();
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
    expect(Array.from(a.y)).toEqual(Array.from(b.y));
    expect(Array.from(a.x)).not.toEqual(Array.from(c.x));
    expect(a.tickCount).toBe(300);
  });

  it('cools down: kinetic energy falls and the run stops below alphaMin', () => {
    const sim = simOf(randomGraph(200, 80));
    const energy: number[] = [];
    while (sim.running) {
      sim.tick();
      energy.push(sim.energy());
    }
    const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
    expect(energy.length).toBe(300);
    expect(mean(energy.slice(260))).toBeLessThan(mean(energy.slice(10, 40)) * 0.05);
    expect(sim.alpha).toBeLessThan(sim.alphaMin);
    // Linked nodes end up much closer than unlinked ones.
    const g = forceGraph(randomGraph(200, 80));
    const d = (i: number, j: number) => Math.hypot(sim.x[i] - sim.x[j], sim.y[i] - sim.y[j]);
    const linked = mean(Array.from(g.source, (s, k) => d(s, g.target[k])).slice(0, 199));
    const any = mean(Array.from({ length: 200 }, (_, i) => d(i, (i * 37 + 11) % 200)));
    expect(linked).toBeLessThan(any * 0.5);
  });

  it('Barnes–Hut forces match the exact pairwise forces within tolerance', () => {
    const r = lcg(11);
    const n = 1500;
    const xs = Float64Array.from({ length: n }, () => (r() - 0.5) * 800);
    const ys = Float64Array.from({ length: n }, () => (r() - 0.5) * 600);
    const m = { strength: -30, alpha: 1, distanceMin2: 1, distanceMax2: Infinity, jiggle: () => 0 };
    const ex = new Float64Array(n);
    const ey = new Float64Array(n);
    manyBodyExact(xs, ys, n, ex, ey, m);
    const tree = new QuadTree();
    tree.build(xs, ys, n);
    expect(tree.mass[0]).toBe(n);
    for (const [theta, tol] of [
      [0.5, 0.02],
      [0.9, 0.06],
    ]) {
      const bx = new Float64Array(n);
      const by = new Float64Array(n);
      manyBodyBarnesHut(xs, ys, n, bx, by, m, tree, theta, new Int32Array(256));
      let err = 0;
      let norm = 0;
      for (let i = 0; i < n; i++) {
        err += (bx[i] - ex[i]) ** 2 + (by[i] - ey[i]) ** 2;
        norm += ex[i] ** 2 + ey[i] ** 2;
      }
      expect(Math.sqrt(err / norm)).toBeLessThan(tol);
    }
  });

  it('the quadtree keeps coincident points', () => {
    const tree = new QuadTree();
    tree.build([1, 1, 1, 5], [2, 2, 2, 5], 4);
    expect(tree.mass[0]).toBe(4);
    expect(tree.cx[0]).toBeCloseTo(2);
    // A large graph switches to Barnes–Hut and still lays out finite positions.
    const sim = simOf(randomGraph(700, 100), { ticks: 30 });
    sim.run();
    expect(Array.from(sim.x).every(Number.isFinite)).toBe(true);
  });

  it('keeps pinned nodes in place', () => {
    const sim = simOf(randomGraph(60, 20));
    sim.pin(5, 120, -40);
    sim.run();
    expect(sim.x[5]).toBe(120);
    expect(sim.y[5]).toBe(-40);
    expect(sim.isPinned(5)).toBe(true);
    sim.unpin(5);
    sim.alpha = 0.3;
    sim.run();
    expect(sim.x[5]).not.toBe(120);
  });

  it('keeps nodes apart by their radius (collision)', () => {
    const nodes = Array.from({ length: 30 }, (_, i) => ({ id: i }));
    const graph = forceGraph({ nodes, links: [] });
    const sim = new ForceSimulation(30, graph.source, graph.target, { charge: 0, gravity: 0.3 }, new Float64Array(30).fill(8));
    sim.run();
    let closest = Infinity;
    for (let i = 0; i < 30; i++) for (let j = i + 1; j < 30; j++) closest = Math.min(closest, Math.hypot(sim.x[i] - sim.x[j], sim.y[i] - sim.y[j]));
    expect(closest).toBeGreaterThan(14);
  });
});

const small: ForceSeriesOptions = {
  type: 'force',
  nodes: [
    { id: 'a', label: 'Alice', group: 'Eng', value: 10 },
    { id: 'b', label: 'Bob', group: 'Eng', value: 4 },
    { id: 'c', label: 'Carol', group: 'Ops' },
    { id: 'd', label: 'Dan', group: 'Ops' },
  ],
  links: [
    { source: 'a', target: 'b', value: 3 },
    { source: 'a', target: 'c' },
    { source: 'a', target: 'd' },
    { source: 'c', target: 'e' },
  ],
};

describe('force series', () => {
  it('builds the graph: implicit nodes, degrees and neighbors', () => {
    const g = forceGraph(small);
    expect(g.ids).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(Array.from(g.degree)).toEqual([3, 1, 2, 1, 1]);
    expect(g.groups).toEqual(['Eng', 'Ops']);
    expect(forceGraph(small)).toBe(g);
  });

  it('colors by group with a legend entry per group; hidden groups leave the summary', () => {
    const s = forceSeries.normalize(small, nctx());
    expect(s[0].points.map((p) => p.label)).toEqual(['Alice', 'Bob', 'Carol', 'Dan', 'e']);
    const legend = forceSeries.legendEntries!(s, f);
    expect(legend.map((e) => e.id)).toEqual(['Eng', 'Ops']);
    expect(legend.map((e) => e.shape)).toEqual(['circle', 'circle']);
    expect(legend[0].color).not.toBe(legend[1].color);
    expect(s[0].points[0].color).toEqual(s[0].points[1].color);
    expect(forceSeries.summarize!(s, f)).toBe('5 nodes and 4 links in 2 groups. Most connected: Alice (3 links), Carol (2 links) and Bob (1 link).');
    const hidden = forceSeries.normalize(small, nctx(['Ops']));
    expect(hidden[0].points[2].datum?.__hidden).toBe(true);
    expect(forceSeries.summarize!(hidden, f)).toBe('3 nodes and 1 link in 1 group. Most connected: Alice (1 link) and Bob (1 link).');
  });

  it('describes nodes for screen readers and tooltips', () => {
    const s = forceSeries.normalize(small, nctx());
    expect(forceSeries.describeItem!(s[0], s[0].points[0], f)).toBe('Alice, Eng, 10, 3 links: Bob, Carol and Dan');
    expect(forceSeries.describeItem!(s[0], s[0].points[4], f)).toBe('e, 1 link: Carol');
    expect(forceSeries.formatValue!(s[0], s[0].points[1], f)).toBe('Bob (Eng): 1 link, 4');
    const lonely = forceSeries.normalize({ type: 'force', nodes: [{ id: 'x' }] }, nctx());
    expect(forceSeries.describeItem!(lonely[0], lonely[0].points[0], f)).toBe('x: no links');
    expect(forceSeries.legendEntries!(lonely, f)).toHaveLength(1);
  });

  it('renders to an SVG string without NaN, with nodes, links and labels', () => {
    const g = randomGraph(80, 30);
    let info: { ticks: number; nodes: number } | null = null;
    const svg = renderToSVGString({ series: [{ type: 'force', ...g, onLayout: (i: { ticks: number; nodes: number }) => (info = i) } as never], legend: { position: 'right' }, animation: false }, { series: [forceSeries], width: 500, height: 360 });
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    expect((svg.match(/<path d="M[^"]*[aA][^"]*" fill="rgb/g) ?? []).length).toBe(80);
    expect(svg).toMatch(/stroke-width/);
    expect(svg).toContain('>g0<');
    expect(info).toMatchObject({ ticks: 300, nodes: 80 });
    // Animated layouts still render their end state on the server.
    const animated = renderToSVGString({ series: [{ type: 'force', ...small, animate: true } as never], animation: false }, { series: [forceSeries], width: 400, height: 300 });
    expect(animated).not.toMatch(/NaN/);
    expect(animated).toContain('Alice');
  });
});

/* ---------------------------------------------------------------- in a chart (D3 SVG renderer) */

beforeAll(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({ font: '' } as Record<string | symbol, unknown>, {
      get: (t, k) => (k in t ? t[k] : k === 'measureText' ? (s: string) => ({ width: s.length * 6 }) : k === 'getLineDash' ? () => [] : () => ({ addColorStop() {} })),
      set: (t, k, v) => ((t[k] = v), true),
    });
  } as never;
  HTMLElement.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 0, right: 500, bottom: 300, width: 500, height: 300, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
});

const charts: Chart[] = [];
afterEach(() => {
  for (const c of charts.splice(0)) c.destroy();
  document.body.innerHTML = '';
});

async function mount(options: Partial<ChartOptions>): Promise<{ chart: Chart; drag: ReturnType<typeof forceDragPlugin> }> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const drag = forceDragPlugin();
  const c = new Chart(el, { animation: false, ...options } as ChartOptions, { series: [forceSeries], engine: { backends: [d3SvgBackend] }, plugins: [drag] });
  charts.push(c);
  await new Promise<void>((r) => c.on('ready', () => r()));
  return { chart: c, drag };
}

const pointer = (type: string, x: number, y: number) => ({ type, button: 0, clientX: x, clientY: y, currentTarget: null }) as unknown as PointerEvent;

describe('force graph chart', () => {
  it('drags a node: it follows the pointer and stays pinned where dropped', async () => {
    const { chart, drag } = await mount({ series: [{ ...small, id: 'net' }] as never });
    expect(chart.describe()).toContain('5 nodes and 4 links in 2 groups.');
    const at = chart.anchorOf('net', 1)!;
    expect(Number.isFinite(at.x) && Number.isFinite(at.y)).toBe(true);
    const series = chart.resolvedSeries[0];
    const sim = forceRendererOf(series)!.simulation('net')!;
    expect(drag.onPointerDown!(pointer('pointerdown', at.x, at.y), at)).toBe(true);
    const target = { x: at.x + 40, y: at.y + 25 };
    expect(drag.onPointerMove!(pointer('pointermove', target.x, target.y), target)).toBe(true);
    drag.onPointerUp!(pointer('pointerup', target.x, target.y), target);
    const moved = chart.anchorOf('net', 1)!;
    expect(moved.x).toBeCloseTo(target.x, 3);
    expect(moved.y).toBeCloseTo(target.y, 3);
    expect(sim.isPinned(1)).toBe(true);
    // The simulation keeps running around the pinned node; it does not move.
    sim.run(50);
    expect(sim.isPinned(1)).toBe(true);
    // A double-click releases it.
    expect(drag.onDoubleClick!(pointer('dblclick', moved.x, moved.y) as unknown as MouseEvent, moved)).toBe(true);
    expect(sim.isPinned(1)).toBe(false);
  });

  it('hover highlights the node and its neighbors; the hit test finds nodes', async () => {
    const { chart } = await mount({ series: [{ ...small, id: 'net' }] as never });
    const at = chart.anchorOf('net', 0)!;
    const hit = chart.hitTestAt(at.x, at.y);
    expect(hit?.dataIndex).toBe(0);
    chart.highlight({ seriesId: 'net', dataIndex: 0 });
    chart.renderFrame(performance.now(), true);
    const svg = chart.root.querySelector('svg')!.innerHTML;
    // Base nodes are faded, the hovered node's neighborhood is drawn again on top.
    expect(svg).toMatch(/opacity/);
    expect((svg.match(/stroke-opacity="0.9"/g) ?? []).length).toBe(3);
  });
});
