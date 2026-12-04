import { color as d3Color } from 'd3-color';
import { select, type Selection } from 'd3-selection';
import type { GpuBackend } from '@rsc-gl/gpu';
import type { VectorDevice, VectorRenderer, VectorScene } from '../engine/vector';
import { clipRect, isClipped, type SvgGradient, type SvgNode } from '../svg/nodes';
import { patternForeground, patternParts, type SvgPattern } from '../marks/pattern';

/**
 * D3 renderers: draw 2D charts without a GPU, as SVG elements (`d3SvgBackend`)
 * or on a 2D canvas (`d3CanvasBackend`).
 *
 * Every frame the chart describes its marks as keyed vector nodes (the same
 * nodes the vector export serializes). A D3 data join matches them to elements
 * by key, so items keep their element across updates (enter / update / exit):
 * live SVG elements for the SVG renderer, a detached node tree that is then
 * painted onto a canvas for the canvas renderer (the classic D3 + Canvas pattern;
 * each element also caches its `Path2D`). Animation runs on the chart's frame
 * loop, so transitions, staggering, highlight fades and loader hand-offs match
 * the GPU renderers. Axes, labels, tooltips and the accessibility layers are
 * shared with the GPU renderers. 3D charts and worker rendering need a GPU.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
type D3Type = 'd3-svg' | 'd3-canvas';

let instances = 0;

/** Options of the D3 SVG renderer. */
export interface D3SvgOptions {
  /**
   * Where text goes: `'svg'` (default) draws axes, tick and data labels and annotations as SVG `<text>`,
   * crisp at any zoom and styleable with CSS; `'canvas'` keeps them on the Canvas2D overlay like the other
   * renderers (pick it if a custom plugin's `drawOverlay` relies on canvas features beyond paths, text and images).
   */
  text?: 'svg' | 'canvas';
}

function vectorDevice(type: D3Type, svgOptions: D3SvgOptions = {}): VectorDevice {
  const none = (what: string) => () => {
    throw new Error(`[rsc-gl] the ${type} renderer has no GPU ${what}: this feature needs WebGPU or WebGL2`);
  };
  return {
    type,
    vector: true,
    limits: { maxTextureSize: 16384, maxInstances: Number.MAX_SAFE_INTEGER },
    lost: false,
    createBuffer: none('buffers'),
    createTexture: none('textures'),
    createPipeline: none('pipelines'),
    createUniforms: none('uniforms'),
    createSurface: none('surfaces'),
    createRenderTarget: none('render targets'),
    onLost: () => () => {},
    destroy() {},
    createVectorRenderer: () => (type === 'd3-svg' ? new D3SvgRenderer(svgOptions.text !== 'canvas') : new D3CanvasRenderer()),
  };
}

const supported = () => typeof document !== 'undefined';

/** A D3 SVG backend with options (see {@link D3SvgOptions}); `d3SvgBackend` is `createD3SvgBackend()`. */
export function createD3SvgBackend(options: D3SvgOptions = {}): GpuBackend {
  return { type: 'd3-svg', isSupported: supported, createDevice: async () => vectorDevice('d3-svg', options) };
}

/** D3 renderer that draws every mark, and the axes and labels, as SVG elements. Best for small and medium charts, crisp at any zoom, styleable with CSS. */
export const d3SvgBackend: GpuBackend = createD3SvgBackend();

/** D3 renderer that paints marks on a 2D canvas. Handles more items than SVG; needs no GPU. */
export const d3CanvasBackend: GpuBackend = { type: 'd3-canvas', isSupported: supported, createDevice: async () => vectorDevice('d3-canvas') };

export { isD3Backend } from '../engine/vector';

/* ------------------------------------------------------------------ shared join */

/** Element bookkeeping: the attributes last written, and a cached Path2D for the canvas painter. */
interface NodeEl extends Element {
  __data__?: SvgNode;
  __rglAttrs?: Record<string, string | number>;
  __rglPath?: { d: string; path: Path2D };
}

/** Last join of one layer: the keys it was given and the elements it produced, in paint order. */
interface LayerState {
  keys: string[];
  els: NodeEl[];
}

const newLayer = (): LayerState => ({ keys: [], els: [] });

const joinKey = (d: SvgNode) => `${d.tag}|${d.key}`;

function sameKeys(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Keyed D3 join of `nodes` into `parent`'s children, in paint order. When the
 * keys match the previous frame (hover, highlight fades, most animation frames)
 * the elements are re-bound in place, skipping the join's key maps and reordering.
 */
function join(parent: Selection<Element, unknown, null, undefined>, state: LayerState, nodes: SvgNode[], create: (d: SvgNode) => Element, apply?: (el: NodeEl, d: SvgNode) => void): NodeEl[] {
  const keys = nodes.map(joinKey);
  if (sameKeys(keys, state.keys)) {
    const els = state.els;
    for (let i = 0; i < els.length; i++) {
      els[i].__data__ = nodes[i];
      apply?.(els[i], nodes[i]);
    }
    return els;
  }
  // A renderer may hand out the same key twice: keep both, as separate elements.
  const seen = new Map<string, number>();
  let data = nodes;
  keys.forEach((k, i) => {
    const c = seen.get(k) ?? 0;
    seen.set(k, c + 1);
    if (c > 0) (data === nodes ? (data = nodes.slice()) : data)[i] = { ...nodes[i], key: `${nodes[i].key}#${c}` };
  });
  const sel = parent
    .selectChildren<Element, SvgNode>()
    .data(data, joinKey)
    .join((enter) => enter.append((d) => create(d)))
    .order();
  const els = sel.nodes() as NodeEl[];
  if (apply) for (let i = 0; i < els.length; i++) apply(els[i], data[i]);
  state.keys = keys;
  state.els = els;
  return els;
}

/** Writes changed attributes and removes the ones a node no longer has (compared with the last write, not the DOM). */
function setAttrs(el: NodeEl, attrs: Record<string, string | number>): void {
  const prev = el.__rglAttrs;
  if (prev === attrs) return;
  for (const n in attrs) {
    const v = attrs[n];
    if (!prev || prev[n] !== v) el.setAttribute(n, String(v));
  }
  if (prev) for (const n in prev) if (!(n in attrs)) el.removeAttribute(n);
  el.__rglAttrs = attrs;
}

/** Patterns referenced by a frame's nodes, by id. */
function patternsOf(layers: SvgNode[][]): Map<string, SvgPattern> {
  const out = new Map<string, SvgPattern>();
  for (const list of layers) for (const n of list) if (n.pattern) out.set(n.pattern.id, n.pattern);
  return out;
}

/** Gradients referenced by a frame's nodes, by id. */
function gradientsOf(layers: SvgNode[][]): Map<string, SvgGradient> {
  const out = new Map<string, SvgGradient>();
  for (const list of layers) for (const n of list) if (n.gradient) out.set(n.gradient.id, n.gradient);
  return out;
}

type ClipBox = ReturnType<typeof clipRect>;
const clipKey = (r: ClipBox) => `${r.x},${r.y},${r.width},${r.height}`;

/* ------------------------------------------------------------------ SVG */

type LayerName = 'back' | 'plot' | 'front';

class D3SvgRenderer implements VectorRenderer {
  readonly element: SVGSVGElement;
  private readonly uid = `rgl-d3-${++instances}-`;
  private readonly svg: Selection<SVGSVGElement, unknown, null, undefined>;
  private readonly defs: Selection<SVGDefsElement, unknown, null, undefined>;
  private readonly groups: Record<LayerName, Selection<Element, unknown, null, undefined>>;
  private readonly state: Record<LayerName, LayerState> = { back: newLayer(), plot: newLayer(), front: newLayer() };
  private readonly plotClip: Selection<SVGRectElement, unknown, null, undefined>;
  private size = '';
  private clipped = false;
  private readonly textLayer: SVGGElement | null = null;
  private text = '';
  /** Set by the chart when the text layer is drawn here (see `renderText`). */
  renderText?: (markup: string) => void;

  constructor(svgText: boolean) {
    this.element = document.createElementNS(SVG_NS, 'svg');
    this.svg = select(this.element).attr('class', 'rgl-d3-svg');
    this.defs = this.svg.append('defs');
    this.plotClip = this.defs.append('clipPath').attr('id', `${this.uid}plot`).append('rect');
    const g = (name: LayerName) => this.svg.append('g').attr('class', `rgl-layer-${name}`) as unknown as Selection<Element, unknown, null, undefined>;
    this.groups = { back: g('back'), plot: g('plot'), front: g('front') };
    if (svgText) {
      // Text sits above the marks; it ignores the pointer so drags pan and zoom as on the other renderers.
      this.textLayer = this.svg.append('g').attr('class', 'rgl-layer-text').attr('pointer-events', 'none').node();
      this.renderText = (markup) => {
        if (markup === this.text) return;
        this.text = markup;
        this.textLayer!.innerHTML = markup;
      };
    }
  }

  render(scene: VectorScene): void {
    const size = `${scene.width}x${scene.height}`;
    if (size !== this.size) {
      this.size = size;
      this.svg.attr('width', scene.width).attr('height', scene.height).attr('viewBox', `0 0 ${scene.width} ${scene.height}`);
    }
    const pc = scene.plotClip;
    if (pc) this.plotClip.attr('x', pc.x).attr('y', pc.y).attr('width', Math.max(0, pc.width)).attr('height', Math.max(0, pc.height));
    if (!!pc !== this.clipped) {
      this.clipped = !!pc;
      this.groups.plot.attr('clip-path', pc ? `url(#${this.uid}plot)` : null);
    }

    // Per-node clip rectangles (lines and areas revealing during their entrance). Nodes with the same rectangle share one clipPath.
    const clips = new Map<string, { id: string; rect: ClipBox }>();
    const apply = (el: NodeEl, d: SvgNode) => {
      // Patterned shapes keep their own colors in forced-colors mode: the pattern is what tells items apart there.
      if (d.pattern && (el as unknown as SVGElement).style.forcedColorAdjust !== 'none') (el as unknown as SVGElement).style.forcedColorAdjust = 'none';
      if (!isClipped(d.clip)) return setAttrs(el, d.attrs);
      const rect = clipRect(d.clip);
      const k = clipKey(rect);
      let c = clips.get(k);
      if (!c) clips.set(k, (c = { id: `${this.uid}c${clips.size}`, rect }));
      const url = `url(#${c.id})`;
      setAttrs(el, el.__rglAttrs?.['clip-path'] === url && sameAttrs(el.__rglAttrs, d.attrs, 'clip-path') ? el.__rglAttrs : { ...d.attrs, 'clip-path': url });
    };
    const create = (d: SvgNode) => document.createElementNS(SVG_NS, d.tag);
    for (const name of ['back', 'plot', 'front'] as const) join(this.groups[name], this.state[name], scene[name], create, apply);

    const gradients = [...gradientsOf([scene.back, scene.plot, scene.front]).values()];
    this.defs
      .selectChildren<SVGLinearGradientElement, SvgGradient>('linearGradient')
      .data(gradients, (g) => g.id)
      .join('linearGradient')
      .attr('id', (g) => g.id)
      .attr('gradientUnits', 'userSpaceOnUse')
      .attr('x1', (g) => g.x1)
      .attr('y1', (g) => g.y1)
      .attr('x2', (g) => g.x2)
      .attr('y2', (g) => g.y2)
      .selectAll<SVGStopElement, SvgGradient['stops'][number]>('stop')
      .data((g) => g.stops)
      .join('stop')
      .attr('offset', (s) => s.offset)
      .attr('stop-color', (s) => s.color)
      .attr('stop-opacity', (s) => s.opacity);
    // Pattern ids follow their content, so an entering pattern is built once and never updated.
    const patterns = [...patternsOf([scene.back, scene.plot, scene.front]).values()];
    this.defs
      .selectChildren<SVGPatternElement, SvgPattern>('pattern')
      .data(patterns, (p) => p.id)
      .join((enter) =>
        enter.append('pattern').each(function (p) {
          const parts = patternParts(p);
          for (const k in parts.pattern) this.setAttribute(k, String(parts.pattern[k]));
          this.style.forcedColorAdjust = 'none';
          if (parts.background) {
            const r = this.appendChild(document.createElementNS(SVG_NS, 'rect'));
            for (const k in parts.background) r.setAttribute(k, String(parts.background[k]));
          }
          const f = this.appendChild(document.createElementNS(SVG_NS, 'path'));
          for (const k in parts.foreground) f.setAttribute(k, String(parts.foreground[k]));
        }),
      );
    this.defs
      .selectChildren<SVGClipPathElement, { id: string; rect: ClipBox }>('clipPath.rgl-node-clip')
      .data([...clips.values()], (c) => c.id)
      .join((enter) => enter.append('clipPath').attr('class', 'rgl-node-clip').call((cp) => cp.append('rect')))
      .attr('id', (c) => c.id)
      .select('rect')
      .attr('x', (c) => c.rect.x)
      .attr('y', (c) => c.rect.y)
      .attr('width', (c) => c.rect.width)
      .attr('height', (c) => c.rect.height);
  }

  async drawTo(g: CanvasRenderingContext2D, x: number, y: number, width: number, height: number): Promise<void> {
    // Rasterize at the target's device-pixel size (not CSS size), so high-ratio exports stay sharp.
    const m = g.getTransform();
    const scale = Math.max(1, Math.hypot(m.a, m.b));
    const clone = this.element.cloneNode(true) as SVGSVGElement;
    // Exports draw text on canvas (an SVG drawn as an image cannot load the page's web fonts).
    clone.querySelector('.rgl-layer-text')?.remove();
    clone.setAttribute('xmlns', SVG_NS);
    clone.setAttribute('width', String(Math.round(width * scale)));
    clone.setAttribute('height', String(Math.round(height * scale)));
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      g.drawImage(img, x, y, width, height);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  destroy(): void {
    this.element.remove();
  }
}

/** True when `a` (minus `skip`) and `b` hold the same attribute values. */
function sameAttrs(a: Record<string, string | number>, b: Record<string, string | number>, skip: string): boolean {
  let n = 0;
  for (const k in b) {
    if (a[k] !== b[k]) return false;
    n++;
  }
  for (const k in a) if (k !== skip) n--;
  return n === 0;
}

/* ------------------------------------------------------------------ canvas */

const num = (v: string | number | undefined, fallback: number): number => {
  const n = typeof v === 'number' ? v : v === undefined ? NaN : parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

class D3CanvasRenderer implements VectorRenderer {
  readonly element: HTMLCanvasElement;
  /** Detached tree the data join runs against; its order is the paint order. */
  private readonly tree: Record<LayerName, Selection<Element, unknown, null, undefined>>;
  private readonly state: Record<LayerName, LayerState> = { back: newLayer(), plot: newLayer(), front: newLayer() };
  private last: VectorScene | null = null;
  /** Rendered pattern tiles by pattern id (content-derived, so they never go stale). */
  private readonly tiles = new Map<string, HTMLCanvasElement | null>();

  constructor() {
    this.element = document.createElement('canvas');
    this.element.className = 'rgl-d3-canvas';
    const root = document.createElement('rgl-scene');
    const layer = () => select(root.appendChild(document.createElement('rgl-layer')) as Element);
    this.tree = { back: layer(), plot: layer(), front: layer() };
  }

  render(scene: VectorScene): void {
    this.last = scene;
    const c = this.element;
    const pw = Math.round(scene.width * scene.dpr);
    const ph = Math.round(scene.height * scene.dpr);
    if (c.width !== pw || c.height !== ph) {
      c.width = pw;
      c.height = ph;
    }
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, pw, ph);
    g.setTransform(scene.dpr, 0, 0, scene.dpr, 0, 0);
    this.paintScene(g, scene);
  }

  private paintScene(g: CanvasRenderingContext2D, scene: VectorScene): void {
    const layers = [scene.back, scene.plot, scene.front];
    const painter = new Painter(g, gradientsOf(layers), patternsOf(layers), this.tiles);
    const create = () => document.createElement('rgl-node');
    for (const name of ['back', 'plot', 'front'] as const) {
      const els = join(this.tree[name], this.state[name], scene[name], create);
      const clip = name === 'plot' ? scene.plotClip : null;
      g.save();
      if (clip) {
        g.beginPath();
        g.rect(clip.x, clip.y, clip.width, clip.height);
        g.clip();
      }
      for (const el of els) painter.paint(el, el.__data__!);
      g.restore();
    }
  }

  async drawTo(g: CanvasRenderingContext2D, x: number, y: number, width: number, height: number): Promise<void> {
    if (!this.last) return;
    // Repaint the vector scene at the target resolution instead of scaling the bitmap.
    g.save();
    g.beginPath();
    g.rect(x, y, width, height);
    g.clip();
    g.translate(x, y);
    g.scale(width / Math.max(1, this.last.width), height / Math.max(1, this.last.height));
    this.paintScene(g, this.last);
    g.restore();
  }

  destroy(): void {
    this.element.remove();
  }
}

/** Paints nodes the way their SVG elements would render, setting only the context state each node changes. */
class Painter {
  private dashed = false;
  private readonly fills = new Map<string, CanvasGradient>();

  private readonly patternFills = new Map<string, CanvasPattern | null>();

  constructor(
    private readonly g: CanvasRenderingContext2D,
    private readonly gradients: Map<string, SvgGradient>,
    private readonly patterns: Map<string, SvgPattern> = new Map(),
    private readonly tiles: Map<string, HTMLCanvasElement | null> = new Map(),
  ) {}

  paint(el: NodeEl, d: SvgNode): void {
    const g = this.g;
    const a = d.attrs;
    const opacity = num(a.opacity, 1);
    if (opacity <= 0) return;
    let path: Path2D | null = null;
    if (d.tag === 'path') {
      const ds = String(a.d ?? '');
      // Static items keep their Path2D across frames.
      if (el.__rglPath?.d !== ds) el.__rglPath = { d: ds, path: new Path2D(ds) };
      path = el.__rglPath.path;
    }
    const clipped = isClipped(d.clip);
    if (clipped) {
      const r = clipRect(d.clip!);
      g.save();
      g.beginPath();
      g.rect(r.x, r.y, r.width, r.height);
      g.clip();
    }
    if (!path) {
      // Circles (thinned typed-array scatter): no Path2D per point.
      g.beginPath();
      g.arc(num(a.cx, 0), num(a.cy, 0), Math.max(0, num(a.r, 0)), 0, Math.PI * 2);
    }
    const fill = a.fill === undefined ? 'black' : String(a.fill);
    if (fill !== 'none') {
      g.globalAlpha = opacity * num(a['fill-opacity'], 1);
      g.fillStyle = fill.startsWith('url(') ? (this.gradient(fill) ?? this.pattern(fill) ?? 'transparent') : fill;
      const rule = a['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero';
      if (path) g.fill(path, rule);
      else g.fill(rule);
    }
    if (a.stroke !== undefined && a.stroke !== 'none') {
      g.globalAlpha = opacity * num(a['stroke-opacity'], 1);
      g.strokeStyle = String(a.stroke);
      g.lineWidth = num(a['stroke-width'], 1);
      g.lineCap = (a['stroke-linecap'] as CanvasLineCap) ?? 'butt';
      g.lineJoin = (a['stroke-linejoin'] as CanvasLineJoin) ?? 'miter';
      const dash = a['stroke-dasharray'];
      if (dash || this.dashed) {
        g.setLineDash(dash ? String(dash).split(/[\s,]+/).map(Number).filter((v) => Number.isFinite(v)) : []);
        this.dashed = !!dash;
      }
      if (path) g.stroke(path);
      else g.stroke();
    }
    if (clipped) {
      g.restore();
      // restore() also brought back the line dash in effect before save().
      this.dashed = g.getLineDash().length > 0;
    }
  }

  /** A repeating canvas pattern for an SVG pattern: its tile rendered at 4x, then rotated and scaled back in place. */
  private pattern(fill: string): CanvasPattern | null {
    const id = fill.slice(5, -1);
    if (this.patternFills.has(id)) return this.patternFills.get(id)!;
    const p = this.patterns.get(id);
    let fillPattern: CanvasPattern | null = null;
    if (p) {
      let tile = this.tiles.get(id);
      if (tile === undefined) this.tiles.set(id, (tile = patternTile(p)));
      fillPattern = tile ? this.g.createPattern(tile, 'repeat') : null;
      if (fillPattern && tile) fillPattern.setTransform(new DOMMatrix().rotateSelf(p.rotate).scaleSelf(p.tile / tile.width, p.tile / tile.height));
    }
    this.patternFills.set(id, fillPattern);
    return fillPattern;
  }

  private gradient(fill: string): CanvasGradient | null {
    let lg = this.fills.get(fill);
    if (lg) return lg;
    const gr = this.gradients.get(fill.slice(5, -1));
    if (!gr) return null;
    lg = this.g.createLinearGradient(gr.x1, gr.y1, gr.x2, gr.y2);
    for (const s of gr.stops) {
      const c = d3Color(s.color);
      lg.addColorStop(s.offset, c ? c.copy({ opacity: s.opacity }).formatRgb() : s.color);
    }
    this.fills.set(fill, lg);
    return lg;
  }
}

const css = (c: readonly number[]) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${c[3] ?? 1})`;

/** Renders one pattern tile (background and foreground, clipped to the tile) into a canvas, 4 pixels per unit. */
function patternTile(p: SvgPattern): HTMLCanvasElement | null {
  const size = Math.max(1, Math.round(p.tile * 4));
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;
  g.scale(size / p.tile, size / p.tile);
  if ((p.background[3] ?? 1) > 0) {
    g.fillStyle = css(p.background);
    g.fillRect(0, 0, p.tile, p.tile);
  }
  const fg = patternForeground(p);
  const path = new Path2D(fg.d);
  if (fg.stroke) {
    g.strokeStyle = css(p.color);
    g.lineWidth = p.weight;
    g.stroke(path);
  } else {
    g.fillStyle = css(p.color);
    g.fill(path);
  }
  return c;
}
