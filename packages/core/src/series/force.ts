import type { GpuDevice, RenderPass } from '@rsc-gl/gpu';
import { EASING_ID, ease, type TransitionOptions } from '../animation/easing';
import { listSome, listText, plural, summarizeEach, valueText } from '../a11y/describe';
import type { Chart } from '../chart/chart';
import type { ChartPlugin, PlotPoint } from '../chart/plugin';
import { isVectorDevice } from '../engine/vector';
import { currentMessages } from '../i18n/messages';
import { packColor, type FrameState } from '../marks/instance-mark';
import { PointMark, writePointInstance } from '../marks/point-mark';
import { SegmentMark, writeSegmentInstance } from '../marks/segment-mark';
import { hlMatch, nodesToString, type HighlightState, type SvgNode } from '../svg/nodes';
import { num, symbolPath } from '../svg/svg';
import { resolveColor, resolvePalette, rgbaToCss, withAlpha, type RGBA } from '../theme/colors';
import type { BaseSeriesOptions, ColorInput } from '../types';
import { ForceSimulation, type ForceSimulationOptions } from './force-layout';
import { formatSeriesValue } from './format-value';
import { toNumber } from './normalize';
import { GridIndex } from './scatter';
import type { HitResult, LayoutContext, LegendEntry, Rect, ResolvedSeries, SeriesDefinition, SeriesPoint, SeriesRenderer } from './types';

export { ForceSimulation, QuadTree, manyBodyExact, manyBodyBarnesHut, lcg, type ForceSimulationOptions } from './force-layout';

/** A node of a force graph. Extra fields are kept on the datum (tooltips, `onItemClick`). */
export interface ForceNode {
  id: string | number;
  /** Text for tooltips, labels and screen readers. Default: the id. */
  label?: string;
  /** Category: nodes of a group share a color and a legend entry (which hides the group). */
  group?: string;
  /** Sizes the node (area follows the value). */
  value?: number;
  /** Overrides the group color. */
  color?: ColorInput;
  /** Starting position (layout units, the origin in the middle). */
  x?: number;
  y?: number;
  /** Keeps the node at `x` / `y`. */
  fixed?: boolean;
  [key: string]: unknown;
}

/** A link between two node ids. */
export interface ForceLink {
  source: string | number;
  target: string | number;
  /** Sets the link width. */
  value?: number;
  [key: string]: unknown;
}

/** What the last layout of a force series cost (`onLayout`). */
export interface ForceLayoutInfo {
  nodes: number;
  links: number;
  /** Ticks run during the layout (the rest play live with `animate`). */
  ticks: number;
  /** Milliseconds the layout ticks took. */
  ms: number;
  /** Whether the many-body force used the Barnes–Hut quadtree. */
  barnesHut: boolean;
}

/**
 * A force-directed network: nodes repel each other, links pull their ends together, and the layout settles
 * over a fixed number of ticks (deterministic for a given `seed`). Colors follow `group`, node area follows
 * `value`, link width follows the link `value`. Add `forceDragPlugin()` to the chart to drag nodes.
 */
export interface ForceSeriesOptions extends BaseSeriesOptions, ForceSimulationOptions {
  type: 'force';
  /** Nodes. Ids only seen in `links` are added as plain nodes. */
  nodes?: ForceNode[];
  links?: ForceLink[];
  /**
   * Play the layout instead of showing its end state: the cooling runs live (one tick per frame) after
   * `warmupTicks`. Default false: every tick runs before the first frame.
   */
  animate?: boolean;
  /** Ticks run before the first frame when `animate` is on. Default 0. */
  warmupTicks?: number;
  /** Node radius in layout units: a number, or `[min, max]` scaled by `value` (area). Default `[4, 12]` with values, else 5. */
  nodeSize?: number | [number, number];
  /** Link width in px: a number, or `[min, max]` scaled by link `value`. Default `[1, 4]` with values, else 1. */
  linkWidth?: number | [number, number];
  /** Link color, or `'source'` / `'target'` for the color of that end. Default a neutral gray. */
  linkColor?: ColorInput | 'source' | 'target';
  /** Link opacity. Default 0.4. */
  linkOpacity?: number;
  /** Colors per group (the palette otherwise). */
  groupColors?: Record<string, ColorInput>;
  /** Node labels: true for all, a number for that many of the most connected. Default: all up to 40 nodes, else the 8 most connected. */
  showLabels?: boolean | number;
  /** A dragged node stays where it is dropped (double-click releases it). Default true. */
  pinOnDrag?: boolean;
  /** Called after each new layout with its size and cost. */
  onLayout?: (info: ForceLayoutInfo) => void;
}

type ForceSeries = ResolvedSeries<ForceSeriesOptions>;

/* ------------------------------------------------------------------ graph model */

/** Nodes, links and adjacency of a force series, built once per `nodes` / `links` arrays. */
export interface ForceGraph {
  nodes: ForceNode[];
  ids: string[];
  index: Map<string, number>;
  source: Int32Array;
  target: Int32Array;
  /** Link value (NaN when absent). */
  linkValue: Float64Array;
  /** Position of each kept link in `links`. */
  linkRow: Int32Array;
  degree: Int32Array;
  /** Neighbors of node i: `adjNode[adjStart[i] .. adjStart[i + 1]]`, and the links to them in `adjLink`. */
  adjStart: Int32Array;
  adjNode: Int32Array;
  adjLink: Int32Array;
  groups: string[];
  /** Group index per node (-1 without a group). */
  groupOf: Int32Array;
  /** Node value (NaN when absent). */
  value: Float64Array;
}

const graphs = new WeakMap<object, { nodes: unknown; graph: ForceGraph }>();
const EMPTY: ForceLink[] = [];

/** The graph of a force series' options (cached per `links` / `nodes` arrays). */
export function forceGraph(o: Pick<ForceSeriesOptions, 'nodes' | 'links'>): ForceGraph {
  const links = o.links ?? EMPTY;
  const key = links === EMPTY ? (o.nodes ?? EMPTY) : links;
  const hit = graphs.get(key);
  if (hit && hit.nodes === o.nodes) return hit.graph;
  const nodes: ForceNode[] = [];
  const index = new Map<string, number>();
  const add = (n: ForceNode) => {
    const id = String(n.id);
    if (index.has(id)) return index.get(id)!;
    index.set(id, nodes.length);
    nodes.push(n);
    return nodes.length - 1;
  };
  for (const n of o.nodes ?? []) if (n && n.id !== undefined && n.id !== null) add(n);
  const src: number[] = [];
  const tgt: number[] = [];
  const val: number[] = [];
  const row: number[] = [];
  links.forEach((l, k) => {
    if (!l || l.source === undefined || l.target === undefined || l.source === null || l.target === null) return;
    src.push(add({ id: l.source }));
    tgt.push(add({ id: l.target }));
    val.push(toNumber(l.value as never) ?? NaN);
    row.push(k);
  });
  const n = nodes.length;
  const m = src.length;
  const degree = new Int32Array(n);
  for (let k = 0; k < m; k++) {
    if (src[k] === tgt[k]) continue;
    degree[src[k]]++;
    degree[tgt[k]]++;
  }
  const adjStart = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) adjStart[i + 1] = adjStart[i] + degree[i];
  const fill = adjStart.slice(0, n);
  const adjNode = new Int32Array(adjStart[n]);
  const adjLink = new Int32Array(adjStart[n]);
  for (let k = 0; k < m; k++) {
    const s = src[k];
    const t = tgt[k];
    if (s === t) continue;
    adjNode[fill[s]] = t;
    adjLink[fill[s]++] = k;
    adjNode[fill[t]] = s;
    adjLink[fill[t]++] = k;
  }
  const groups: string[] = [];
  const groupIndex = new Map<string, number>();
  const groupOf = new Int32Array(n).fill(-1);
  const value = new Float64Array(n).fill(NaN);
  nodes.forEach((nd, i) => {
    if (nd.group !== undefined && nd.group !== null && nd.group !== '') {
      const g = String(nd.group);
      if (!groupIndex.has(g)) {
        groupIndex.set(g, groups.length);
        groups.push(g);
      }
      groupOf[i] = groupIndex.get(g)!;
    }
    value[i] = toNumber(nd.value as never) ?? NaN;
  });
  const graph: ForceGraph = {
    nodes,
    ids: nodes.map((nd) => String(nd.id)),
    index,
    source: Int32Array.from(src),
    target: Int32Array.from(tgt),
    linkValue: Float64Array.from(val),
    linkRow: Int32Array.from(row),
    degree,
    adjStart,
    adjNode,
    adjLink,
    groups,
    groupOf,
    value,
  };
  graphs.set(key, { nodes: o.nodes, graph });
  return graph;
}

/** Maps values onto `[lo, hi]` by square root (area for radii), or a constant. */
function sqrtScale(values: Float64Array, range: number | [number, number] | undefined, fallbackRange: [number, number], constant: number): (i: number) => number {
  if (typeof range === 'number') return () => range;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min > max) return () => (range ? (range[0] + range[1]) / 2 : constant);
  const [lo, hi] = range ?? fallbackRange;
  const a = Math.sqrt(Math.max(0, min));
  const b = Math.sqrt(Math.max(0, max));
  return (i) => {
    const v = values[i];
    if (!Number.isFinite(v)) return lo;
    return b > a ? lo + ((Math.sqrt(Math.max(0, v)) - a) / (b - a)) * (hi - lo) : (lo + hi) / 2;
  };
}

const nodeName = (g: ForceGraph, i: number) => {
  const n = g.nodes[i];
  return n.label !== undefined && n.label !== null ? String(n.label) : g.ids[i];
};

/** Visible nodes (their group shown) of a series. */
const shownNode = (s: ForceSeries, i: number) => !s.points[i]?.datum?.__hidden;

/* ------------------------------------------------------------------ renderer */

/** Simulation, fit and styles of one force series. */
interface View {
  s: ForceSeries;
  g: ForceGraph;
  sim: ForceSimulation;
  /** Parameters the simulation was built with (a change starts a new one). */
  start: string;
  forces: string;
  /** Layout units to plot pixels. */
  k: number;
  tx: number;
  ty: number;
  /** A node was dragged: the fit stays put until the next layout. */
  userMoved: boolean;
  /** The fit follows the live layout (animate) until it settles. */
  refit: boolean;
  /** Radius in layout units. */
  r: Float32Array;
  fill: Uint32Array;
  hidden: Uint8Array;
  linkW: Float32Array;
  linkC: Uint32Array;
  linkHidden: Uint8Array;
  /** Instance offset of this series' nodes / links in the shared arrays. */
  nodeAt: number;
  linkAt: number;
  labels: number[];
  pinOnDrag: boolean;
}

const NO_TRANSITION: TransitionOptions = { duration: 0, easing: 'linear', stagger: 0 };
/** Renderers by the series they last laid out (the drag plugin finds a series' simulation through it). */
const owners = new WeakMap<object, ForceRenderer>();

/** Options that start the layout over (from the spiral). */
const startSig = (o: ForceSeriesOptions) => JSON.stringify([o.seed, o.ticks, o.alphaMin, o.animate, o.warmupTicks]);
/** Force options: a change re-runs the layout from the current positions. */
const forceSig = (o: ForceSeriesOptions) => JSON.stringify([o.charge, o.theta, o.barnesHutThreshold, o.distanceMax, o.linkDistance, o.linkStrength, o.gravity, o.collide, o.collidePadding, o.velocityDecay, o.nodeSize]);

const unpack = (c: number) => ({ rgb: `rgb(${c & 255},${(c >>> 8) & 255},${(c >>> 16) & 255})`, a: ((c >>> 24) & 255) / 255 });

class ForceRenderer implements SeriesRenderer {
  private nodes: PointMark;
  private links: SegmentMark;
  /** The hovered node's neighborhood, drawn on top unfaded. */
  private hlNodes: PointMark;
  private hlLinks: SegmentMark;
  private views = new Map<string, View>();
  private order: View[] = [];
  private nodeCount = 0;
  private linkCount = 0;
  /** Node centers and radii in plot pixels (NaN for hidden nodes). */
  private sx = new Float32Array(0);
  private sy = new Float32Array(0);
  private rpx = new Float32Array(0);
  private index: GridIndex | null = null;
  private plot: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private stroke: RGBA = [1, 1, 1, 1];
  private textColor = '#222';
  private fontFamily = 'sans-serif';
  private enter: { start: number; transition: TransitionOptions } | null = null;
  private lastTick = -1;
  /** Bumped whenever positions change (the hover layer is rebuilt). */
  private version = 0;
  private hlKey = '';
  private vector: boolean;
  /** Server rendering: no GPU resources. */
  private headless = false;

  constructor(private device: GpuDevice) {
    this.nodes = new PointMark(device);
    this.links = new SegmentMark(device);
    this.hlNodes = new PointMark(device);
    this.hlLinks = new SegmentMark(device);
    this.nodes.strokeWidth = 1;
    this.hlNodes.strokeWidth = 1.5;
    this.hlNodes.hoverGrow = 0;
    this.vector = isVectorDevice(device);
  }

  layout(all: ResolvedSeries[], ctx: LayoutContext): void {
    const series = (all as ForceSeries[]).filter((s) => !s.hidden);
    const prevPlot = this.order.length ? this.plot : null;
    this.plot = ctx.plot;
    this.headless = !!ctx.headless;
    this.stroke = ctx.scheme === 'dark' ? [0.11, 0.11, 0.125, 1] : [1, 1, 1, 1];
    this.textColor = ctx.theme.textColor;
    this.fontFamily = ctx.theme.fontFamily;
    const next = new Map<string, View>();
    let nodeAt = 0;
    let linkAt = 0;
    for (const s of series) {
      owners.set(s, this);
      const o = s.options;
      const g = forceGraph(o);
      const n = g.nodes.length;
      const start = startSig(o);
      const forces = forceSig(o);
      const prev = this.views.get(s.id);
      const radiusOf = sqrtScale(g.value, o.nodeSize, [4, 12], 5);
      const r = new Float32Array(n);
      for (let i = 0; i < n; i++) r[i] = radiusOf(i);
      let sim: ForceSimulation;
      let fresh = false;
      if (prev && prev.g === g && prev.start === start && prev.forces === forces) sim = prev.sim;
      else {
        // A new graph, or new forces, keep the positions of the nodes the previous layout had.
        const old = prev && prev.start === start ? prev : null;
        sim = new ForceSimulation(n, g.source, g.target, o, r, (i) => {
          const nd = g.nodes[i];
          if (typeof nd.x === 'number' && typeof nd.y === 'number') return { x: nd.x, y: nd.y };
          const j = old?.g.index.get(g.ids[i]);
          return j === undefined ? undefined : { x: old!.sim.x[j], y: old!.sim.y[j] };
        });
        g.nodes.forEach((nd, i) => {
          if (nd.fixed && typeof nd.x === 'number' && typeof nd.y === 'number') sim.pin(i, nd.x, nd.y);
        });
        if (old) {
          let kept = 0;
          for (const id of g.ids) {
            const j = old.g.index.get(id);
            if (j === undefined) continue;
            kept++;
            if (old.sim.isPinned(j)) sim.pin(g.index.get(id)!, old.sim.x[j], old.sim.y[j]);
          }
          if (kept > n / 2) sim.alpha = 0.5;
        }
        fresh = true;
      }
      // Server rendering and exports cannot play the layout.
      const live = !!o.animate && !ctx.headless;
      if (fresh) {
        const t0 = performance.now();
        const ticks = live ? sim.run(Math.max(0, o.warmupTicks ?? 0)) : sim.run();
        o.onLayout?.({ nodes: n, links: g.source.length, ticks, ms: performance.now() - t0, barnesHut: n > (o.barnesHutThreshold ?? 500) });
      }
      const hidden = new Uint8Array(n);
      for (let i = 0; i < n; i++) hidden[i] = shownNode(s, i) ? 0 : 1;
      const fill = new Uint32Array(n);
      for (let i = 0; i < n; i++) fill[i] = packColor(s.points[i]?.color ?? s.color);
      const m = g.source.length;
      const widthOf = sqrtScale(g.linkValue, o.linkWidth, [1, 4], 1);
      const linkW = new Float32Array(m);
      const linkC = new Uint32Array(m);
      const linkHidden = new Uint8Array(m);
      const opacity = o.linkOpacity ?? 0.4;
      const lc = o.linkColor;
      const base = packColor(withAlpha(lc && lc !== 'source' && lc !== 'target' ? resolveColor(lc, ctx.scheme) : resolveColor('gray-500', ctx.scheme), opacity));
      for (let k = 0; k < m; k++) {
        linkW[k] = widthOf(k);
        const end = lc === 'source' ? g.source[k] : lc === 'target' ? g.target[k] : -1;
        linkC[k] = end >= 0 ? packColor(withAlpha(s.points[end]?.color ?? s.color, opacity)) : base;
        linkHidden[k] = hidden[g.source[k]] || hidden[g.target[k]] || g.source[k] === g.target[k] ? 1 : 0;
      }
      const view: View = {
        s,
        g,
        sim,
        start,
        forces,
        k: 1,
        tx: 0,
        ty: 0,
        userMoved: false,
        refit: live,
        r,
        fill,
        hidden,
        linkW,
        linkC,
        linkHidden,
        nodeAt,
        linkAt,
        labels: [],
        pinOnDrag: o.pinOnDrag !== false,
      };
      // The same simulation in the same plot keeps its framing (a legend toggle, a dragged node); otherwise fit.
      const samePlot = prev && prev.sim === sim && prevPlot && prevPlot.x === ctx.plot.x && prevPlot.y === ctx.plot.y && prevPlot.width === ctx.plot.width && prevPlot.height === ctx.plot.height;
      if (samePlot) {
        view.k = prev.k;
        view.tx = prev.tx;
        view.ty = prev.ty;
        view.userMoved = prev.userMoved;
        view.refit = prev.refit && live;
      } else this.fit(view, 1);
      // Labels: every node of a small graph, else the most connected.
      const want = o.showLabels === undefined ? (n <= 40 ? n : 8) : o.showLabels === true ? n : o.showLabels === false ? 0 : Math.max(0, o.showLabels);
      if (want > 0) {
        const ids = Array.from({ length: n }, (_, i) => i).filter((i) => !hidden[i]);
        if (want < ids.length) ids.sort((a, b) => g.degree[b] - g.degree[a] || a - b);
        view.labels = ids.slice(0, Math.min(want, 400));
      }
      next.set(s.id, view);
      nodeAt += n;
      linkAt += m;
    }
    this.views = next;
    this.order = [...next.values()];
    this.nodeCount = nodeAt;
    this.linkCount = linkAt;
    this.sx = this.sx.length >= nodeAt ? this.sx : new Float32Array(nodeAt);
    this.sy = this.sy.length >= nodeAt ? this.sy : new Float32Array(nodeAt);
    this.rpx = this.rpx.length >= nodeAt ? this.rpx : new Float32Array(nodeAt);
    this.enter = ctx.enterAnimation && ctx.transition.duration > 0 && !ctx.headless ? { start: ctx.now, transition: { ...ctx.transition, stagger: 0 } } : null;
    this.lastTick = ctx.now;
    this.project();
    this.write(ctx.now);
  }

  /** Fits the layout into the plot (`blend` < 1 moves part of the way, for a smooth live fit). */
  private fit(v: View, blend: number): void {
    const p = this.plot;
    const { sim, r, hidden } = v;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < sim.n; i++) {
      if (hidden[i]) continue;
      const x = sim.x[i];
      const y = sim.y[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      x0 = Math.min(x0, x - r[i]);
      x1 = Math.max(x1, x + r[i]);
      y0 = Math.min(y0, y - r[i]);
      y1 = Math.max(y1, y + r[i]);
    }
    const pad = 10;
    let k = 1;
    let cx = 0;
    let cy = 0;
    if (x0 <= x1) {
      const w = Math.max(1e-6, x1 - x0);
      const h = Math.max(1e-6, y1 - y0);
      k = Math.max(0.01, Math.min(1.5, (p.width - pad * 2) / w, (p.height - pad * 2) / h));
      cx = (x0 + x1) / 2;
      cy = (y0 + y1) / 2;
    }
    const tx = p.x + p.width / 2 - cx * k;
    const ty = p.y + p.height / 2 - cy * k;
    if (blend >= 1) {
      v.k = k;
      v.tx = tx;
      v.ty = ty;
    } else {
      v.k += (k - v.k) * blend;
      v.tx += (tx - v.tx) * blend;
      v.ty += (ty - v.ty) * blend;
    }
  }

  /** Node radius in px at the current fit (keeps small nodes visible in large graphs). */
  private radiusPx(v: View, i: number): number {
    return v.r[i] * Math.min(1.25, Math.max(0.35, v.k));
  }

  /** Simulation positions to plot pixels. */
  private project(): void {
    for (const v of this.order) {
      const { sim, hidden } = v;
      for (let i = 0; i < sim.n; i++) {
        const at = v.nodeAt + i;
        if (hidden[i]) {
          this.sx[at] = NaN;
          this.sy[at] = NaN;
          this.rpx[at] = 0;
          continue;
        }
        this.sx[at] = sim.x[i] * v.k + v.tx;
        this.sy[at] = sim.y[i] * v.k + v.ty;
        this.rpx[at] = this.radiusPx(v, i);
      }
    }
    // Tiny nodes (large graphs) drop the ring, which would cover their fill.
    let sum = 0;
    let shown = 0;
    for (let i = 0; i < this.nodeCount; i++) {
      if (this.rpx[i] > 0) {
        sum += this.rpx[i];
        shown++;
      }
    }
    this.nodes.strokeWidth = shown && sum / shown < 2.5 ? 0 : 1;
    this.index = null;
    this.version++;
  }

  /** Writes the GPU instances of every node and link. */
  private write(now: number): void {
    if (this.vector || this.headless) return;
    const e = this.enter && now - this.enter.start < this.enter.transition.duration ? this.enter : null;
    const t = e ? e.transition : NO_TRANSITION;
    const at = e ? e.start : now;
    const { sx, sy, rpx } = this;
    const stroke = packColor(this.stroke);
    const nodeOwner = this.order;
    // Nodes, series after series.
    let vi = 0;
    this.nodes.updateDirect(
      this.nodeCount,
      (f, u, o, i) => {
        while (vi < nodeOwner.length - 1 && i >= nodeOwner[vi + 1].nodeAt) vi++;
        const v = nodeOwner[vi];
        const j = i - v.nodeAt;
        const size = v.hidden[j] ? 0 : rpx[i] * 2;
        writePointInstance(f, u, o, v.hidden[j] ? 0 : sx[i], v.hidden[j] ? 0 : sy[i], size, v.fill[j], stroke, v.s.index, j, 0, e ? 0 : size);
      },
      t,
      at,
    );
    let li = 0;
    this.links.updateDirect(
      this.linkCount,
      (f, u, o, k) => {
        while (li < nodeOwner.length - 1 && k >= nodeOwner[li + 1].linkAt) li++;
        const v = nodeOwner[li];
        const j = k - v.linkAt;
        const a = v.nodeAt + v.g.source[j];
        const b = v.nodeAt + v.g.target[j];
        const hide = v.linkHidden[j];
        const c = v.linkC[j];
        writeSegmentInstance(f, u, o, hide ? 0 : sx[a], hide ? 0 : sy[a], hide ? 0 : sx[b], hide ? 0 : sy[b], hide ? 0 : v.linkW[j], c, v.s.index, -2, e ? c & 0x00ffffff : c);
      },
      t,
      at,
    );
    this.hlKey = '';
  }

  /** Runs one simulation tick per frame while some simulation is warm, and re-fits a live layout. */
  private advance(now: number): void {
    if (now === this.lastTick) return;
    this.lastTick = now;
    let moved = false;
    for (const v of this.order) {
      if (!v.sim.running) {
        v.refit = false;
        continue;
      }
      v.sim.tick();
      if (v.refit && !v.userMoved) this.fit(v, 0.2);
      moved = true;
    }
    if (moved) {
      this.project();
      this.write(now);
    }
  }

  /** The view and node index of a hovered / dragged node, from the highlight state. */
  private hovered(hl: HighlightState): { v: View; i: number } | null {
    if (hl[3] < 0.5 || hl[1] < 0) return null;
    const v = this.order.find((x) => x.s.index === hl[0]);
    if (!v || hl[1] >= v.sim.n || v.hidden[hl[1]]) return null;
    return { v, i: hl[1] };
  }

  /** Writes the hover layer: the node's links and neighbors, keyed as the highlighted item so they draw unfaded. */
  private writeHover(hl: HighlightState): boolean {
    const h = this.hovered(hl);
    if (!h) {
      this.hlKey = '';
      return false;
    }
    const key = `${h.v.s.index}|${h.i}|${this.version}`;
    if (key === this.hlKey) return true;
    this.hlKey = key;
    const { v, i } = h;
    const g = v.g;
    const from = g.adjStart[i];
    const to = g.adjStart[i + 1];
    const stroke = packColor(this.stroke);
    const { sx, sy, rpx } = this;
    const nodes: number[] = [];
    const links: number[] = [];
    for (let a = from; a < to; a++) {
      if (v.hidden[g.adjNode[a]]) continue;
      nodes.push(g.adjNode[a]);
      links.push(g.adjLink[a]);
    }
    nodes.push(i);
    this.hlLinks.updateDirect(links.length, (f, u, o, q) => {
      const k = links[q];
      const a = v.nodeAt + g.source[k];
      const b = v.nodeAt + g.target[k];
      const c = v.linkC[k];
      writeSegmentInstance(f, u, o, sx[a], sy[a], sx[b], sy[b], v.linkW[k] + 0.5, ((c & 0x00ffffff) | (230 << 24)) >>> 0, v.s.index, i);
    });
    this.hlNodes.updateDirect(nodes.length, (f, u, o, q) => {
      const j = nodes[q];
      const at = v.nodeAt + j;
      const size = rpx[at] * 2 + (j === i ? 4 : 0);
      writePointInstance(f, u, o, sx[at], sy[at], size, v.fill[j], stroke, v.s.index, i, 0);
    });
    return true;
  }

  draw(pass: RenderPass, frame: FrameState): void {
    if (!frame.exporting) this.advance(frame.now);
    this.links.draw(pass, frame);
    this.nodes.draw(pass, frame);
    if (this.writeHover(frame.highlight)) {
      this.hlLinks.draw(pass, frame);
      this.hlNodes.draw(pass, frame);
    }
  }

  drawOverlay(g: CanvasRenderingContext2D, _ctx: LayoutContext, now: number): void {
    const e = this.enter;
    const raw = e ? (now - e.start) / Math.max(1, e.transition.duration) : 1;
    const alpha = ease(Math.min(1, Math.max(0, raw * 2 - 1)), EASING_ID.cubicOut);
    if (alpha <= 0) return;
    const hov = this.hoveredFromLast;
    const seen = new Set<number>();
    g.save();
    g.globalAlpha = alpha;
    g.font = `500 11px ${this.fontFamily}`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillStyle = this.textColor;
    const label = (v: View, i: number, bold: boolean) => {
      const at = v.nodeAt + i;
      if (seen.has(at) || v.hidden[i] || !Number.isFinite(this.sx[at])) return;
      seen.add(at);
      if (bold) g.font = `700 11px ${this.fontFamily}`;
      g.fillText(nodeName(v.g, i), this.sx[at] + this.rpx[at] + 3, this.sy[at]);
      if (bold) g.font = `500 11px ${this.fontFamily}`;
    };
    if (hov) {
      label(hov.v, hov.i, true);
      const gr = hov.v.g;
      const deg = gr.adjStart[hov.i + 1] - gr.adjStart[hov.i];
      if (deg <= 8) for (let a = gr.adjStart[hov.i]; a < gr.adjStart[hov.i + 1]; a++) label(hov.v, gr.adjNode[a], false);
    }
    for (const v of this.order) for (const i of v.labels) label(v, i, false);
    g.restore();
  }

  /** The hovered node of the last drawn frame (labels in the overlay follow it). */
  private get hoveredFromLast(): { v: View; i: number } | null {
    const k = this.hlKey.split('|');
    if (k.length < 2) return null;
    const v = this.order.find((x) => x.s.index === Number(k[0]));
    return v ? { v, i: Number(k[1]) } : null;
  }

  /** Vector nodes: links merged into one path per color and width, nodes as circles (paths for exports). */
  private vectorNodes(now: number, hl: HighlightState, exporting: boolean): SvgNode[] {
    const out: SvgNode[] = [];
    const e = this.enter;
    const p = !exporting && e && now - e.start < e.transition.duration ? ease(Math.min(1, (now - e.start) / e.transition.duration), EASING_ID[e.transition.easing]) : 1;
    const active = hl[3] >= 0.5;
    const fade = active ? hl[2] : 1;
    const { sx, sy, rpx } = this;
    for (const v of this.order) {
      const g = v.g;
      const buckets = new Map<string, string[]>();
      for (let k = 0; k < g.source.length; k++) {
        if (v.linkHidden[k]) continue;
        const a = v.nodeAt + g.source[k];
        const b = v.nodeAt + g.target[k];
        const key = `${v.linkC[k]}|${Math.round(v.linkW[k] * 4) / 4}`;
        let list = buckets.get(key);
        if (!list) buckets.set(key, (list = []));
        list.push(`M${num(sx[a])},${num(sy[a])}L${num(sx[b])},${num(sy[b])}`);
      }
      let bi = 0;
      for (const [key, parts] of buckets) {
        const [c, w] = key.split('|');
        const col = unpack(Number(c));
        const attrs: Record<string, string | number> = { d: parts.join(''), fill: 'none', stroke: col.rgb, 'stroke-opacity': num(col.a * p), 'stroke-width': Number(w) };
        if (fade < 1) attrs.opacity = num(fade);
        out.push({ key: `force:${v.s.id}:l${bi++}`, tag: 'path', attrs });
      }
    }
    const stroke = rgbaToCss(this.stroke);
    const ring = this.nodes.strokeWidth;
    for (const v of this.order) {
      for (let i = 0; i < v.sim.n; i++) {
        if (v.hidden[i]) continue;
        const at = v.nodeAt + i;
        const match = hlMatch(hl, v.s.index, i);
        const size = (rpx[at] * 2 + (match ? 4 : 0)) * p;
        if (size <= 0.01) continue;
        const col = unpack(v.fill[i]);
        const attrs: Record<string, string | number> = exporting
          ? { d: symbolPath(0, sx[at], sy[at], size), fill: col.rgb }
          : { cx: num(sx[at]), cy: num(sy[at]), r: num(size / 2), fill: col.rgb };
        if (ring) Object.assign(attrs, { stroke, 'stroke-width': ring });
        if (col.a < 1) attrs['fill-opacity'] = num(col.a);
        if (active && !match) attrs.opacity = num(fade);
        out.push({ key: `force:${v.s.id}:n${i}`, tag: exporting ? 'path' : 'circle', attrs });
      }
    }
    // Hover layer: the node's links and neighbors at full opacity.
    const h = this.hovered(hl);
    if (h) {
      const { v, i } = h;
      const g = v.g;
      const parts: string[] = [];
      for (let a = g.adjStart[i]; a < g.adjStart[i + 1]; a++) {
        const j = g.adjNode[a];
        if (v.hidden[j]) continue;
        const k = g.adjLink[a];
        const s = v.nodeAt + g.source[k];
        const t = v.nodeAt + g.target[k];
        const col = unpack(v.linkC[k]);
        out.push({ key: `force:${v.s.id}:hl${k}`, tag: 'path', attrs: { d: `M${num(sx[s])},${num(sy[s])}L${num(sx[t])},${num(sy[t])}`, fill: 'none', stroke: col.rgb, 'stroke-opacity': 0.9, 'stroke-width': num(v.linkW[k] + 0.5) } });
        parts.push(String(j));
      }
      for (const js of [...parts, String(i)]) {
        const j = Number(js);
        const at = v.nodeAt + j;
        const col = unpack(v.fill[j]);
        const size = rpx[at] * 2 + (j === i ? 4 : 0);
        out.push({ key: `force:${v.s.id}:hn${j}`, tag: 'circle', attrs: { cx: num(sx[at]), cy: num(sy[at]), r: num(size / 2), fill: col.rgb, stroke, 'stroke-width': 1.5 } });
      }
      this.hlKey = `${v.s.index}|${i}|v`;
    } else this.hlKey = '';
    return out;
  }

  svgNodes(frame: FrameState): SvgNode[] {
    if (!frame.exporting) this.advance(frame.now);
    return this.vectorNodes(frame.now, frame.highlight, !!frame.exporting);
  }

  toSvg(now: number): string {
    return nodesToString(this.vectorNodes(now, [-1, -1, 1, 0], true));
  }

  hitTest(x: number, y: number): HitResult | null {
    if (!this.nodeCount) return null;
    if (!this.index) {
      const p = this.plot;
      this.index = new GridIndex(this.sx, this.sy, this.nodeCount, p.x - 40, p.y - 40, p.width + 80, p.height + 80, 16);
    }
    const hit = this.index.nearest(x, y, 30);
    if (!hit) return null;
    const v = this.order.find((o, k) => hit.i >= o.nodeAt && (k === this.order.length - 1 || hit.i < this.order[k + 1].nodeAt));
    if (!v || v.s.options.excludeFromInteraction) return null;
    const r = this.rpx[hit.i];
    if (hit.d > r + 4) return null;
    return { series: v.s, dataIndex: hit.i - v.nodeAt, anchor: { x: this.sx[hit.i], y: this.sy[hit.i] - r }, distance: Math.max(0, hit.d - r) };
  }

  itemAnchor(seriesId: string, dataIndex: number): { x: number; y: number } | null {
    const v = this.views.get(seriesId);
    if (!v || dataIndex < 0 || dataIndex >= v.sim.n || v.hidden[dataIndex]) return null;
    const at = v.nodeAt + dataIndex;
    return { x: this.sx[at], y: this.sy[at] };
  }

  isAnimating(now: number): boolean {
    return (!!this.enter && now - this.enter.start < this.enter.transition.duration) || this.order.some((v) => v.sim.running);
  }

  /* -------------------------------------------------------------- dragging (see `forceDragPlugin`) */

  /** Moves node `i` of series `s` to plot point `p` and keeps the simulation warm while it is held. */
  dragTo(s: ResolvedSeries, i: number, p: PlotPoint): void {
    const v = this.views.get(s.id);
    if (!v || i < 0 || i >= v.sim.n) return;
    const pl = this.plot;
    const px = Math.min(pl.x + pl.width, Math.max(pl.x, p.x));
    const py = Math.min(pl.y + pl.height, Math.max(pl.y, p.y));
    v.userMoved = true;
    v.sim.pin(i, (px - v.tx) / v.k, (py - v.ty) / v.k);
    v.sim.alphaTarget = 0.3;
    if (v.sim.alpha < 0.3) v.sim.alpha = 0.3;
    this.project();
    this.write(performance.now());
  }

  /** Ends a drag: the simulation cools down; the node stays pinned unless `pinOnDrag` is off. */
  dragEnd(s: ResolvedSeries, i: number): void {
    const v = this.views.get(s.id);
    if (!v) return;
    v.sim.alphaTarget = 0;
    if (!v.pinOnDrag) v.sim.unpin(i);
  }

  /** Releases a pinned node (it moves with the others again). */
  release(s: ResolvedSeries, i: number): boolean {
    const v = this.views.get(s.id);
    if (!v || !v.sim.isPinned(i)) return false;
    v.sim.unpin(i);
    if (v.sim.alpha < 0.1) v.sim.alpha = 0.1;
    return true;
  }

  /** The simulation of a series (tests, custom interactions). */
  simulation(seriesId: string): ForceSimulation | null {
    return this.views.get(seriesId)?.sim ?? null;
  }

  setDevice(device: GpuDevice): void {
    this.device = device;
    this.nodes.setDevice(device);
    this.links.setDevice(device);
    this.hlNodes.setDevice(device);
    this.hlLinks.setDevice(device);
    this.vector = isVectorDevice(device);
    // Instances were lost with the old device.
    this.write(performance.now());
  }

  destroy(): void {
    this.nodes.destroy();
    this.links.destroy();
    this.hlNodes.destroy();
    this.hlLinks.destroy();
  }
}

/** The renderer that last laid out `series` (a force series), if any. */
export function forceRendererOf(series: ResolvedSeries): { simulation(seriesId: string): ForceSimulation | null } | null {
  return owners.get(series) ?? null;
}

/* ------------------------------------------------------------------ series definition */

export const forceSeries: SeriesDefinition<ForceSeriesOptions> = {
  type: 'force',
  coordinates: 'polar',
  normalize(o, ctx) {
    const g = forceGraph(o);
    const palette = o.colors ? resolvePalette(o.colors, ctx.scheme) : null;
    const groupColor = g.groups.map((name, k) => resolveColor(o.groupColors?.[name] ?? (palette ? palette[k % palette.length] : ctx.nextColor()), ctx.scheme));
    const ungrouped = g.groupOf.some((x) => x < 0);
    const color = resolveColor(o.color ?? (ungrouped || !g.groups.length ? ctx.nextColor() : '#888'), ctx.scheme);
    const points: SeriesPoint[] = g.nodes.map((nd, i) => {
      const gi = g.groupOf[i];
      const group = gi >= 0 ? g.groups[gi] : undefined;
      const value = g.value[i];
      return {
        key: g.ids[i],
        index: i,
        x: g.ids[i],
        y: Number.isFinite(value) ? value : null,
        label: nodeName(g, i),
        color: nd.color ? resolveColor(nd.color, ctx.scheme) : gi >= 0 ? groupColor[gi] : color,
        datum: { ...nd, __id: g.ids[i], __group: group, __hidden: group !== undefined && ctx.isHidden(group), __degree: g.degree[i] },
      };
    });
    return [
      {
        id: o.id ?? 'force-0',
        type: 'force',
        label: o.label ?? 'Network',
        index: ctx.nextIndex(),
        color,
        colorCss: rgbaToCss(color),
        options: o.cursor === undefined ? { ...o, cursor: 'grab' } : o,
        points,
        hidden: false,
        xAxisId: 'x',
        yAxisId: 'y',
        legendShape: 'circle',
      },
    ];
  },
  legendEntries(series) {
    return series.flatMap((s): LegendEntry[] => {
      const g = forceGraph(s.options);
      if (!g.groups.length) return [{ id: s.id, label: s.label, color: s.colorCss, shape: 'circle', seriesIndex: s.index }];
      return g.groups.map((name, k) => {
        const i = g.groupOf.indexOf(k);
        return { id: name, label: name, color: rgbaToCss(s.points[i]?.color ?? s.color), shape: 'circle', seriesIndex: s.index };
      });
    });
  },
  formatValue(s, p, f) {
    const g = forceGraph(s.options);
    const group = p.datum?.__group as string | undefined;
    const value = p.y !== null && p.y !== undefined ? `, ${formatSeriesValue(s, p.y, f, 'tooltip', p.index)}` : '';
    return `${p.label}${group ? ` (${group})` : ''}: ${plural(g.degree[p.index] ?? 0, 'link', f)}${value}`;
  },
  describeItem(s, p, f) {
    const g = forceGraph(s.options);
    const i = p.index;
    const names: string[] = [];
    for (let a = g.adjStart[i]; a < g.adjStart[i + 1]; a++) if (shownNode(s, g.adjNode[a])) names.push(nodeName(g, g.adjNode[a]));
    const group = p.datum?.__group as string | undefined;
    return currentMessages().forceNode({
      name: p.label ?? g.ids[i],
      group,
      value: p.y !== null && p.y !== undefined ? valueText(s, p.y, f, p.index) : undefined,
      links: plural(names.length, 'link', f),
      count: names.length,
      neighbors: listSome(names, 5),
    });
  },
  summarize: (series, f) =>
    summarizeEach(series, (s) => {
      const g = forceGraph(s.options);
      const m = currentMessages();
      const shown: number[] = [];
      for (let i = 0; i < g.nodes.length; i++) if (shownNode(s, i)) shown.push(i);
      let links = 0;
      for (let k = 0; k < g.source.length; k++) if (g.source[k] !== g.target[k] && shownNode(s, g.source[k]) && shownNode(s, g.target[k])) links++;
      const groups = new Set<number>();
      for (const i of shown) if (g.groupOf[i] >= 0) groups.add(g.groupOf[i]);
      // Links to hidden groups do not count.
      const degree = (i: number) => {
        let d = 0;
        for (let a = g.adjStart[i]; a < g.adjStart[i + 1]; a++) if (shownNode(s, g.adjNode[a])) d++;
        return d;
      };
      const hubs = shown
        .map((i) => ({ i, d: degree(i) }))
        .filter((h) => h.d > 0)
        .sort((a, b) => b.d - a.d || a.i - b.i)
        .slice(0, 3)
        .map((h) => m.forceHub(nodeName(g, h.i), plural(h.d, 'link', f)));
      return m.forceSummary({ nodes: plural(shown.length, 'node', f), links: plural(links, 'link', f), groups: groups.size ? plural(groups.size, 'group', f) : undefined, hubs: listText(hubs) });
    }),
  createRenderer: (d) => new ForceRenderer(d),
};

/* ------------------------------------------------------------------ dragging */

/**
 * Lets the pointer drag the nodes of force series: the node follows the pointer while the simulation keeps
 * running around it, and stays pinned where it is dropped (`pinOnDrag`); a double-click releases it. Add it to
 * the chart's plugins (the React `ForceGraphChart` does).
 */
export function forceDragPlugin(): ChartPlugin {
  let chart: Chart | null = null;
  let drag: { r: ForceRenderer; s: ResolvedSeries; i: number; x: number; y: number; moved: boolean; el: HTMLElement | null } | null = null;
  const nodeAt = (p: PlotPoint) => {
    const hit = chart?.hitTestAt(p.x, p.y);
    const r = hit ? owners.get(hit.series) : undefined;
    return hit && r && !hit.series.options.excludeFromInteraction ? { hit, r } : null;
  };
  return {
    name: 'forceDrag',
    attach(c) {
      chart = c;
    },
    onPointerDown(e, p) {
      if (e.button > 0) return;
      const at = nodeAt(p);
      if (!at) return;
      drag = { r: at.r, s: at.hit.series, i: at.hit.dataIndex, x: p.x, y: p.y, moved: false, el: e.currentTarget as HTMLElement | null };
      return true;
    },
    onPointerMove(_e, p) {
      if (!drag) return;
      if (!drag.moved) {
        if (Math.hypot(p.x - drag.x, p.y - drag.y) < 3) return true;
        drag.moved = true;
        chart?.suppressClick();
        if (drag.el) drag.el.style.cursor = 'grabbing';
      }
      drag.r.dragTo(drag.s, drag.i, p);
      chart?.invalidate();
      return true;
    },
    onPointerUp() {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (d.moved) {
        d.r.dragEnd(d.s, d.i);
        if (d.el) d.el.style.cursor = '';
        chart?.invalidate();
      }
    },
    onPointerCancel() {
      if (drag?.moved) drag.r.dragEnd(drag.s, drag.i);
      if (drag?.el) drag.el.style.cursor = '';
      drag = null;
    },
    onDoubleClick(_e, p) {
      const at = nodeAt(p);
      if (!at || !at.r.release(at.hit.series, at.hit.dataIndex)) return;
      chart?.invalidate();
      return true;
    },
    destroy() {
      chart = null;
      drag = null;
    },
  };
}
