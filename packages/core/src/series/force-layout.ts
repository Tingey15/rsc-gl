/**
 * A force-directed layout in the manner of d3-force, with no dependencies: many-body repulsion (exact below
 * `barnesHutThreshold` nodes, Barnes–Hut quadtree above), link springs, centering, a gentle pull towards the
 * middle (`gravity`) and collision. Alpha cools from 1 to `alphaMin` over `ticks` ticks; the same inputs and
 * `seed` always give the same layout.
 */

export interface ForceSimulationOptions {
  /** Seed of the random numbers (initial jitter, separating coincident nodes). Same seed, same layout. Default 1. */
  seed?: number;
  /** Ticks the cooling schedule takes (alpha from 1 to `alphaMin`). Default 300. */
  ticks?: number;
  /** Many-body strength per node: negative repels, positive attracts. Default -30. */
  charge?: number;
  /** Barnes–Hut accuracy: a cell narrower than `theta` × its distance acts as one body. Default 0.9. */
  theta?: number;
  /** Above this many nodes the many-body force uses the Barnes–Hut quadtree; at or below, exact pairs. Default 500. */
  barnesHutThreshold?: number;
  /** Many-body forces ignore pairs further apart than this. Default Infinity. */
  distanceMax?: number;
  /** Rest length of the link springs. Default 30. */
  linkDistance?: number;
  /** Spring stiffness. Default: 1 / the smaller degree of the two ends (as in d3-force), so hubs are not pulled apart. */
  linkStrength?: number;
  /** Pull of every node towards the origin, keeping disconnected parts together. Default 0.05; 0 turns it off. */
  gravity?: number;
  /** Collision strength (0–1), with `radius` + `collidePadding` per node; 0 turns collision off. Default 0.7. */
  collide?: number;
  /** Extra space between colliding nodes. Default 1. */
  collidePadding?: number;
  /** Fraction of the velocity lost each tick. Default 0.4. */
  velocityDecay?: number;
  /** Alpha below which the simulation stops. Default 0.001. */
  alphaMin?: number;
}

const INITIAL_RADIUS = 10;
const INITIAL_ANGLE = Math.PI * (3 - Math.sqrt(5));
const MAX_DEPTH = 40;

/** The linear congruential generator d3 uses: deterministic numbers in [0, 1). */
export function lcg(seed: number): () => number {
  let s = (Math.abs(Math.floor(seed)) % 4294967296) || 1;
  return () => {
    s = (1664525 * s + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/**
 * Point-region quadtree over node positions, rebuilt each tick into reused typed arrays. Each cell keeps its
 * bounds, its point count and the sum of its points' positions (for the center of charge); leaves chain
 * coincident points.
 */
export class QuadTree {
  kind = new Int8Array(0);
  child = new Int32Array(0);
  head = new Int32Array(0);
  next = new Int32Array(0);
  x0 = new Float64Array(0);
  y0 = new Float64Array(0);
  size = new Float64Array(0);
  mass = new Float64Array(0);
  cx = new Float64Array(0);
  cy = new Float64Array(0);
  cells = 0;

  private grow(n: number): void {
    const cap = Math.max(16, Math.ceil(n * 1.5));
    const g8 = (a: Int8Array) => {
      const b = new Int8Array(cap);
      b.set(a.subarray(0, this.cells));
      return b;
    };
    const g32 = (a: Int32Array, k: number) => {
      const b = new Int32Array(cap * k);
      b.set(a.subarray(0, this.cells * k));
      return b;
    };
    const g64 = (a: Float64Array) => {
      const b = new Float64Array(cap);
      b.set(a.subarray(0, this.cells));
      return b;
    };
    this.kind = g8(this.kind);
    this.child = g32(this.child, 4);
    this.head = g32(this.head, 1);
    this.x0 = g64(this.x0);
    this.y0 = g64(this.y0);
    this.size = g64(this.size);
    this.mass = g64(this.mass);
    this.cx = g64(this.cx);
    this.cy = g64(this.cy);
  }

  private cell(x0: number, y0: number, size: number): number {
    if (this.cells >= this.kind.length) this.grow(this.cells + 1);
    const c = this.cells++;
    this.kind[c] = 0;
    this.head[c] = -1;
    this.child[c * 4] = this.child[c * 4 + 1] = this.child[c * 4 + 2] = this.child[c * 4 + 3] = -1;
    this.x0[c] = x0;
    this.y0[c] = y0;
    this.size[c] = size;
    this.mass[c] = 0;
    this.cx[c] = 0;
    this.cy[c] = 0;
    return c;
  }

  private childFor(c: number, px: number, py: number): number {
    const h = this.size[c] / 2;
    const right = px >= this.x0[c] + h ? 1 : 0;
    const down = py >= this.y0[c] + h ? 2 : 0;
    const slot = c * 4 + right + down;
    let q = this.child[slot];
    if (q < 0) {
      q = this.cell(this.x0[c] + right * h, this.y0[c] + (down ? h : 0), h);
      this.child[slot] = q;
    }
    return q;
  }

  /** Rebuilds the tree over the first `n` positions (non-finite positions are left out). */
  build(xs: ArrayLike<number>, ys: ArrayLike<number>, n: number): void {
    this.cells = 0;
    if (this.next.length < n) this.next = new Int32Array(Math.ceil(n * 1.25));
    if (this.kind.length < n * 2) this.grow(n * 2);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = xs[i];
      const y = ys[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (x0 > x1) {
      this.cell(0, 0, 1);
      return;
    }
    // A square root cell, slightly larger so the far edge falls inside.
    const size = Math.max(x1 - x0, y1 - y0, 1e-6) * (1 + 1e-9) + 1e-9;
    this.cell(x0, y0, size);
    const { next } = this;
    for (let i = 0; i < n; i++) {
      const x = xs[i];
      const y = ys[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      let c = 0;
      let depth = 0;
      for (;;) {
        this.mass[c] += 1;
        this.cx[c] += x;
        this.cy[c] += y;
        const k = this.kind[c];
        if (k === 0) {
          this.kind[c] = 1;
          this.head[c] = i;
          next[i] = -1;
          break;
        }
        if (k === 1) {
          const j = this.head[c];
          if ((xs[j] === x && ys[j] === y) || depth >= MAX_DEPTH) {
            next[i] = j;
            this.head[c] = i;
            break;
          }
          // Split: the chain moves down into one child (its points are coincident), then i continues below.
          this.kind[c] = 2;
          this.head[c] = -1;
          const q = this.childFor(c, xs[j], ys[j]);
          this.kind[q] = 1;
          this.head[q] = j;
          for (let p = j; p >= 0; p = next[p]) {
            this.mass[q] += 1;
            this.cx[q] += xs[p];
            this.cy[q] += ys[p];
          }
        }
        c = this.childFor(c, x, y);
        depth++;
      }
    }
    for (let c = 0; c < this.cells; c++) {
      if (this.mass[c] > 0) {
        this.cx[c] /= this.mass[c];
        this.cy[c] /= this.mass[c];
      }
    }
  }
}

/** Shared state of the many-body functions. */
interface ManyBody {
  strength: number;
  alpha: number;
  distanceMin2: number;
  distanceMax2: number;
  jiggle: () => number;
}

/** Exact many-body forces: every pair (O(n²)). Adds to `vx` / `vy`. */
export function manyBodyExact(xs: ArrayLike<number>, ys: ArrayLike<number>, n: number, vx: Float64Array, vy: Float64Array, m: ManyBody): void {
  const k = m.strength * m.alpha;
  for (let i = 0; i < n; i++) {
    const xi = xs[i];
    const yi = ys[i];
    let ax = 0;
    let ay = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      let dx = xs[j] - xi;
      let dy = ys[j] - yi;
      let l = dx * dx + dy * dy;
      if (l >= m.distanceMax2) continue;
      if (dx === 0) {
        dx = m.jiggle();
        l += dx * dx;
      }
      if (dy === 0) {
        dy = m.jiggle();
        l += dy * dy;
      }
      if (l < m.distanceMin2) l = Math.sqrt(m.distanceMin2 * l);
      ax += (dx * k) / l;
      ay += (dy * k) / l;
    }
    vx[i] += ax;
    vy[i] += ay;
  }
}

/** Barnes–Hut many-body forces over a built quadtree (O(n log n)). Adds to `vx` / `vy`. */
export function manyBodyBarnesHut(xs: ArrayLike<number>, ys: ArrayLike<number>, n: number, vx: Float64Array, vy: Float64Array, m: ManyBody, tree: QuadTree, theta: number, stack: Int32Array): void {
  const theta2 = theta * theta;
  const k = m.strength * m.alpha;
  const { kind, child, head, next, size, mass, cx, cy } = tree;
  for (let i = 0; i < n; i++) {
    const xi = xs[i];
    const yi = ys[i];
    if (!Number.isFinite(xi) || !Number.isFinite(yi)) continue;
    let ax = 0;
    let ay = 0;
    let top = 0;
    stack[top++] = 0;
    while (top > 0) {
      const c = stack[--top];
      if (kind[c] === 0) continue;
      const w = size[c];
      let dx = cx[c] - xi;
      let dy = cy[c] - yi;
      let l = dx * dx + dy * dy;
      if ((w * w) / theta2 < l) {
        // Far enough: the cell acts as one body at its center of charge.
        if (l < m.distanceMax2) {
          if (dx === 0) {
            dx = m.jiggle();
            l += dx * dx;
          }
          if (dy === 0) {
            dy = m.jiggle();
            l += dy * dy;
          }
          if (l < m.distanceMin2) l = Math.sqrt(m.distanceMin2 * l);
          const f = (k * mass[c]) / l;
          ax += dx * f;
          ay += dy * f;
        }
        continue;
      }
      if (kind[c] === 2) {
        for (let q = 0; q < 4; q++) {
          const ch = child[c * 4 + q];
          if (ch >= 0) stack[top++] = ch;
        }
        continue;
      }
      if (l >= m.distanceMax2) continue;
      for (let j = head[c]; j >= 0; j = next[j]) {
        if (j === i) continue;
        dx = xs[j] - xi;
        dy = ys[j] - yi;
        l = dx * dx + dy * dy;
        if (dx === 0) {
          dx = m.jiggle();
          l += dx * dx;
        }
        if (dy === 0) {
          dy = m.jiggle();
          l += dy * dy;
        }
        if (l < m.distanceMin2) l = Math.sqrt(m.distanceMin2 * l);
        ax += (dx * k) / l;
        ay += (dy * k) / l;
      }
    }
    vx[i] += ax;
    vy[i] += ay;
  }
}

/** A running force simulation over `n` nodes and the links `source[k]` → `target[k]`. */
export class ForceSimulation {
  readonly n: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  /** Fixed positions (NaN = free). */
  readonly fx: Float64Array;
  readonly fy: Float64Array;
  /** Collision radius per node (before padding). */
  readonly radius: Float64Array;
  alpha = 1;
  alphaTarget = 0;
  readonly alphaMin: number;
  alphaDecay: number;
  /** Ticks run so far. */
  tickCount = 0;
  private readonly velocityDecay: number;
  private readonly random: () => number;
  private readonly tree = new QuadTree();
  private stack = new Int32Array(256);
  private readonly bias: Float64Array;
  private readonly strengths: Float64Array;
  private readonly distances: Float64Array;
  private grid: { start: Int32Array; items: Int32Array; cellOf: Int32Array } | null = null;

  constructor(
    n: number,
    readonly source: Int32Array,
    readonly target: Int32Array,
    readonly options: ForceSimulationOptions = {},
    radius?: ArrayLike<number>,
    /** Starting position of a node (e.g. kept from an earlier layout); undefined places it on the spiral. */
    initial?: (i: number) => { x: number; y: number } | undefined,
  ) {
    this.n = n;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.vx = new Float64Array(n);
    this.vy = new Float64Array(n);
    this.fx = new Float64Array(n).fill(NaN);
    this.fy = new Float64Array(n).fill(NaN);
    this.radius = new Float64Array(n);
    if (radius) for (let i = 0; i < n; i++) this.radius[i] = radius[i] ?? 0;
    this.random = lcg(options.seed ?? 1);
    this.alphaMin = options.alphaMin ?? 0.001;
    this.alphaDecay = 1 - Math.pow(this.alphaMin, 1 / Math.max(1, options.ticks ?? 300));
    this.velocityDecay = 1 - (options.velocityDecay ?? 0.4);
    // Phyllotaxis spiral (as d3-force), turned and jittered by the seed.
    const turn = this.random() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const at = initial?.(i);
      if (at && Number.isFinite(at.x) && Number.isFinite(at.y)) {
        this.x[i] = at.x;
        this.y[i] = at.y;
        continue;
      }
      const r = INITIAL_RADIUS * Math.sqrt(0.5 + i);
      const a = i * INITIAL_ANGLE + turn;
      this.x[i] = r * Math.cos(a) + (this.random() - 0.5) * 2;
      this.y[i] = r * Math.sin(a) + (this.random() - 0.5) * 2;
    }
    // Link springs: d3-force's degree-based strength and bias.
    const m = source.length;
    const count = new Float64Array(n);
    for (let k = 0; k < m; k++) {
      count[source[k]]++;
      count[target[k]]++;
    }
    this.bias = new Float64Array(m);
    this.strengths = new Float64Array(m);
    this.distances = new Float64Array(m).fill(options.linkDistance ?? 30);
    for (let k = 0; k < m; k++) {
      const s = count[source[k]];
      const t = count[target[k]];
      this.bias[k] = s / (s + t);
      this.strengths[k] = options.linkStrength ?? 1 / Math.min(s, t);
    }
  }

  /** True while the simulation still moves (alpha above `alphaMin`, or reheated towards `alphaTarget`). */
  get running(): boolean {
    return this.alpha >= this.alphaMin || this.alphaTarget >= this.alphaMin;
  }

  /** Kinetic energy: the sum of squared velocities of the free nodes. */
  energy(): number {
    let e = 0;
    for (let i = 0; i < this.n; i++) if (Number.isNaN(this.fx[i])) e += this.vx[i] * this.vx[i] + this.vy[i] * this.vy[i];
    return e;
  }

  /** Fixes node `i` at (x, y) until `unpin`. */
  pin(i: number, x: number, y: number): void {
    this.fx[i] = x;
    this.fy[i] = y;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = 0;
    this.vy[i] = 0;
  }

  unpin(i: number): void {
    this.fx[i] = NaN;
    this.fy[i] = NaN;
  }

  isPinned(i: number): boolean {
    return !Number.isNaN(this.fx[i]);
  }

  /** Runs until cool (at most `max` ticks, default: the rest of the schedule). */
  run(max = Infinity): number {
    let done = 0;
    while (done < max && this.alpha >= this.alphaMin) {
      this.tick();
      done++;
    }
    return done;
  }

  /** One step: cool alpha, apply every force, integrate. */
  tick(): void {
    this.alpha += (this.alphaTarget - this.alpha) * this.alphaDecay;
    const alpha = this.alpha;
    this.tickCount++;
    this.links(alpha);
    this.manyBody(alpha);
    this.gravity(alpha);
    this.collide();
    const { n, x, y, vx, vy, fx, fy } = this;
    const decay = this.velocityDecay;
    for (let i = 0; i < n; i++) {
      if (Number.isNaN(fx[i])) {
        vx[i] *= decay;
        vy[i] *= decay;
        x[i] += vx[i];
        y[i] += vy[i];
      } else {
        x[i] = fx[i];
        y[i] = fy[i];
        vx[i] = 0;
        vy[i] = 0;
      }
    }
    this.center();
  }

  private jiggle = () => (this.random() - 0.5) * 1e-6;

  private links(alpha: number): void {
    const { x, y, vx, vy, source, target, bias, strengths, distances } = this;
    for (let k = 0; k < source.length; k++) {
      const s = source[k];
      const t = target[k];
      if (s === t) continue;
      let dx = x[t] + vx[t] - x[s] - vx[s] || this.jiggle();
      let dy = y[t] + vy[t] - y[s] - vy[s] || this.jiggle();
      let l = Math.sqrt(dx * dx + dy * dy);
      l = ((l - distances[k]) / l) * alpha * strengths[k];
      dx *= l;
      dy *= l;
      const b = bias[k];
      vx[t] -= dx * b;
      vy[t] -= dy * b;
      vx[s] += dx * (1 - b);
      vy[s] += dy * (1 - b);
    }
  }

  /** Adds the many-body forces at `alpha` to the velocities (exact or Barnes–Hut by the node count). */
  manyBody(alpha: number, exact = this.n <= (this.options.barnesHutThreshold ?? 500)): void {
    const strength = this.options.charge ?? -30;
    if (!strength || this.n < 2) return;
    const dmax = this.options.distanceMax ?? Infinity;
    const m: ManyBody = { strength, alpha, distanceMin2: 1, distanceMax2: dmax * dmax, jiggle: this.jiggle };
    if (exact) {
      manyBodyExact(this.x, this.y, this.n, this.vx, this.vy, m);
      return;
    }
    this.tree.build(this.x, this.y, this.n);
    // Depth-first traversal holds at most 3 cells per level plus one.
    if (this.stack.length < MAX_DEPTH * 4 + 8) this.stack = new Int32Array(MAX_DEPTH * 4 + 8);
    manyBodyBarnesHut(this.x, this.y, this.n, this.vx, this.vy, m, this.tree, this.options.theta ?? 0.9, this.stack);
  }

  private gravity(alpha: number): void {
    const g = this.options.gravity ?? 0.05;
    if (!g) return;
    const { n, x, y, vx, vy } = this;
    const k = g * alpha;
    for (let i = 0; i < n; i++) {
      vx[i] -= x[i] * k;
      vy[i] -= y[i] * k;
    }
  }

  /** Moves the free nodes so the mean position is the origin. */
  private center(): void {
    const { n, x, y, fx } = this;
    if (!n) return;
    let sx = 0;
    let sy = 0;
    let free = 0;
    for (let i = 0; i < n; i++) {
      sx += x[i];
      sy += y[i];
      if (Number.isNaN(fx[i])) free++;
    }
    // With pinned nodes the others keep their place relative to them.
    if (free < n) return;
    sx /= n;
    sy /= n;
    for (let i = 0; i < n; i++) {
      x[i] -= sx;
      y[i] -= sy;
    }
  }

  /** Separates overlapping nodes (radius + padding), on a uniform grid of the predicted positions. */
  private collide(): void {
    const strength = this.options.collide ?? 0.7;
    if (!strength || this.n < 2) return;
    const pad = this.options.collidePadding ?? 1;
    const { n, x, y, vx, vy, radius } = this;
    let maxR = 0;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      maxR = Math.max(maxR, radius[i] + pad);
      const px = x[i] + vx[i];
      const py = y[i] + vy[i];
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
    }
    if (maxR <= 0 || !Number.isFinite(x0 + x1 + y0 + y1)) return;
    const cell = maxR * 2;
    const cols = Math.max(1, Math.min(2048, Math.floor((x1 - x0) / cell) + 1));
    const rows = Math.max(1, Math.min(2048, Math.floor((y1 - y0) / cell) + 1));
    const cw = Math.max(cell, (x1 - x0) / cols + 1e-9);
    const ch = Math.max(cell, (y1 - y0) / rows + 1e-9);
    const cells = cols * rows;
    let g = this.grid;
    if (!g || g.start.length < cells + 1 || g.items.length < n) {
      g = this.grid = { start: new Int32Array(Math.max(cells + 1, g?.start.length ?? 0)), items: new Int32Array(Math.max(n, g?.items.length ?? 0)), cellOf: new Int32Array(Math.max(n, g?.cellOf.length ?? 0)) };
    }
    const { start, items, cellOf } = g;
    start.fill(0, 0, cells + 1);
    for (let i = 0; i < n; i++) {
      const cx = Math.min(cols - 1, Math.floor((x[i] + vx[i] - x0) / cw));
      const cy = Math.min(rows - 1, Math.floor((y[i] + vy[i] - y0) / ch));
      const c = cy * cols + cx;
      cellOf[i] = c;
      start[c + 1]++;
    }
    for (let c = 0; c < cells; c++) start[c + 1] += start[c];
    const cursor = start.slice(0, cells);
    for (let i = 0; i < n; i++) items[cursor[cellOf[i]]++] = i;
    for (let i = 0; i < n; i++) {
      const ri = radius[i] + pad;
      const ri2 = ri * ri;
      const c = cellOf[i];
      const gx = c % cols;
      const gy = (c - gx) / cols;
      for (let yy = Math.max(0, gy - 1); yy <= Math.min(rows - 1, gy + 1); yy++) {
        for (let xx = Math.max(0, gx - 1); xx <= Math.min(cols - 1, gx + 1); xx++) {
          const cc = yy * cols + xx;
          for (let k = start[cc]; k < start[cc + 1]; k++) {
            const j = items[k];
            if (j <= i) continue;
            const rj = radius[j] + pad;
            const r = ri + rj;
            let dx = x[i] + vx[i] - x[j] - vx[j];
            let dy = y[i] + vy[i] - y[j] - vy[j];
            let l = dx * dx + dy * dy;
            if (l >= r * r) continue;
            if (dx === 0) {
              dx = this.jiggle();
              l += dx * dx;
            }
            if (dy === 0) {
              dy = this.jiggle();
              l += dy * dy;
            }
            l = Math.sqrt(l);
            l = ((r - l) / l) * strength;
            dx *= l;
            dy *= l;
            const rj2 = rj * rj;
            const w = rj2 / (ri2 + rj2);
            vx[i] += dx * w;
            vy[i] += dy * w;
            vx[j] -= dx * (1 - w);
            vy[j] -= dy * (1 - w);
          }
        }
      }
    }
  }
}
