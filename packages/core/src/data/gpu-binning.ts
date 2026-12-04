import type { GpuDevice } from '@rsc-gl/gpu';

/**
 * 2D binning of points into a grid of counts, on the GPU (WebGPU compute) or the CPU, with identical
 * integer results.
 *
 * Bins are half-open, `[edge[k], edge[k + 1])`, except the last, which also holds the top edge; values
 * outside the edges and non-finite values are skipped. The CPU path computes each bin exactly in double
 * precision. The GPU works in 32-bit floats, so every point it cannot place with certainty (one that
 * sits within its rounding error of an edge) is handed back and placed on the CPU by the same rule:
 * the counts always match the CPU path exactly.
 */

/** Where binning runs. 'auto' uses the GPU above a point count when the device can compute (WebGPU). */
export type BinningMode = 'auto' | 'cpu' | 'gpu';

/** `nx × ny` equal cells over [x0, x1] × [y0, y1]. A value on x1 / y1 falls in the last cell. */
export interface BinGrid2D {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  nx: number;
  ny: number;
}

/** Ascending bin edges per axis (`n + 1` edges for `n` bins), e.g. from a histogram's binning rule. */
export interface BinEdges2D {
  xEdges: Float64Array;
  yEdges: Float64Array;
}

/** Points to bin: separate x / y arrays, or interleaved `x, y` pairs. */
export type BinPoints2D = { x: ArrayLike<number>; y: ArrayLike<number> } | { positions: ArrayLike<number> };

export interface BinPoints2DOptions {
  /** Default 'auto'. 'gpu' falls back to the CPU on devices without compute, or for grids 32-bit floats cannot place. */
  mode?: BinningMode;
  /** 'auto' uses the GPU from this many points. Default 250,000. */
  gpuThreshold?: number;
}

export interface BinPoints2DResult {
  /** Row-major counts: `counts[iy * nx + ix]`. */
  counts: Uint32Array;
  nx: number;
  ny: number;
  /** Points counted (inside the grid). */
  total: number;
  /** Where the counts were computed. */
  backend: 'gpu' | 'cpu';
}

/** Default point count from which 'auto' bins on the GPU. */
export const GPU_BINNING_THRESHOLD = 250_000;

/** Edges of `n` equal bins over [lo, hi]; the last edge is exactly `hi`. */
export function gridEdges(lo: number, hi: number, n: number): Float64Array {
  const count = Math.max(1, Math.floor(n));
  const out = new Float64Array(count + 1);
  for (let i = 0; i <= count; i++) out[i] = i === count ? hi : lo + ((hi - lo) * i) / count;
  return out;
}

const edgesOf = (g: BinGrid2D | BinEdges2D): BinEdges2D => ('xEdges' in g ? g : { xEdges: gridEdges(g.x0, g.x1, g.nx), yEdges: gridEdges(g.y0, g.y1, g.ny) });

/**
 * Bin index of a value for ascending `edges`, or -1 outside them (NaN included). Exact: uniform edges
 * use one multiply, then settle values that sit on an edge against the edge itself; uneven edges use a
 * binary search.
 */
export function binIndexer(edges: ArrayLike<number>): (v: number) => number {
  const nb = edges.length - 1;
  if (nb < 1) return () => -1;
  const e0 = edges[0];
  const eN = edges[nb];
  const w = (eN - e0) / nb;
  let uniform = true;
  for (let i = 1; i < nb && uniform; i++) if (Math.abs(edges[i] - e0 - w * i) > Math.abs(w) * 1e-6) uniform = false;
  const scale = nb / (eN - e0);
  return (v) => {
    if (!(v >= e0 && v <= eN)) return -1;
    if (uniform) {
      let k = Math.floor((v - e0) * scale);
      if (k >= nb) k = nb - 1;
      if (k < nb - 1 && v >= edges[k + 1]) k++;
      else if (k > 0 && v < edges[k]) k--;
      return k;
    }
    let a = 0;
    let b = nb;
    while (a < b) {
      const m = (a + b) >>> 1;
      if (edges[m + 1] <= v) a = m + 1;
      else b = m;
    }
    return a >= nb ? nb - 1 : a;
  };
}

/** Number of points and readers for their coordinates. */
function readers(p: BinPoints2D): { n: number; xAt: (i: number) => number; yAt: (i: number) => number } {
  if ('positions' in p) {
    const a = p.positions;
    return { n: a.length >> 1, xAt: (i) => a[2 * i], yAt: (i) => a[2 * i + 1] };
  }
  return { n: Math.min(p.x.length, p.y.length), xAt: (i) => p.x[i], yAt: (i) => p.y[i] };
}

/** Number of points in `p`. */
export const pointCount = (p: BinPoints2D): number => readers(p).n;

/** Bins points on the CPU (synchronous). The reference every other path matches. */
export function binPoints2DSync(points: BinPoints2D, grid: BinGrid2D | BinEdges2D): BinPoints2DResult {
  const { xEdges, yEdges } = edgesOf(grid);
  const nx = Math.max(0, xEdges.length - 1);
  const ny = Math.max(0, yEdges.length - 1);
  const counts = new Uint32Array(nx * ny);
  let total = 0;
  if (nx && ny) {
    const ix = binIndexer(xEdges);
    const iy = binIndexer(yEdges);
    if ('positions' in points) {
      const a = points.positions;
      for (let i = 0, len = a.length - 1; i < len; i += 2) {
        const c = ix(a[i]);
        if (c < 0) continue;
        const r = iy(a[i + 1]);
        if (r < 0) continue;
        counts[r * nx + c]++;
        total++;
      }
    } else {
      const { x, y } = points;
      for (let i = 0, len = Math.min(x.length, y.length); i < len; i++) {
        const c = ix(x[i]);
        if (c < 0) continue;
        const r = iy(y[i]);
        if (r < 0) continue;
        counts[r * nx + c]++;
        total++;
      }
    }
  }
  return { counts, nx, ny, total, backend: 'cpu' };
}

/* ------------------------------------------------------------------ GPU (WebGPU compute) */

/**
 * One invocation per point (grid-stride loop). Values arrive as raw 32-bit words so non-finite ones are
 * recognised from their bits (shader float math may assume there are none). `cell` returns the bin, -1
 * outside the grid, or -2 when the value lies within its rounding error `m` of an edge: those points go
 * to `amb` (a counter, then indices) and the CPU places them.
 * @internal
 */
export const BIN2D_WGSL = /* wgsl */ `
struct Params {
  x0: f32, sx: f32, xLo: f32, xHi: f32,
  y0: f32, sy: f32, yLo: f32, yHi: f32,
  nx: u32, ny: u32, count: u32, cap: u32,
  stride: u32, xOff: u32, yOff: u32, base: f32,
};
@group(0) @binding(0) var<storage, read> data: array<u32>;
@group(0) @binding(1) var<storage, read_write> bins: array<atomic<u32>>;
@group(0) @binding(2) var<storage, read_write> amb: array<atomic<u32>>;
@group(0) @binding(3) var<uniform> p: Params;

fn cell(bits: u32, o: f32, s: f32, lo: f32, hi: f32, n: u32) -> i32 {
  if ((bits & 0x7f800000u) == 0x7f800000u) { return -1; }
  let v = bitcast<f32>(bits);
  if (v < lo || v > hi) { return -1; }
  let f = (v - o) * s;
  let m = p.base + ((abs(v) + abs(o)) * s + abs(f)) * 3.6e-7;
  let r = round(f);
  if (abs(f - r) <= m) {
    if (r < 0.0 || r > f32(n)) { return -1; }
    return -2;
  }
  let c = floor(f);
  if (c < 0.0 || c >= f32(n)) { return -1; }
  return i32(c);
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let step = groups.x * 256u;
  for (var i = id.x; i < p.count; i = i + step) {
    let a = cell(data[i * p.stride + p.xOff], p.x0, p.sx, p.xLo, p.xHi, p.nx);
    if (a == -1) { continue; }
    let b = cell(data[i * p.stride + p.yOff], p.y0, p.sy, p.yLo, p.yHi, p.ny);
    if (b == -1) { continue; }
    if (a == -2 || b == -2) {
      let k = atomicAdd(&amb[0], 1u);
      if (k < p.cap) { atomicStore(&amb[k + 1u], i); }
      continue;
    }
    atomicAdd(&bins[u32(b) * p.nx + u32(a)], 1u);
  }
}
`;

/** Relative error allowed per term of the shader's `(v - o) * s` (six units in the last place of a 32-bit float). */
const F32_ERR = 3.6e-7;
/** Points per dispatch: 32 MiB of interleaved floats, well inside WebGPU's default storage binding limit. */
const CHUNK = 1 << 22;
/** Largest grid binned on the GPU (cells). */
const MAX_GPU_CELLS = 1 << 22;

interface GpuAxis {
  o: number;
  s: number;
  lo: number;
  hi: number;
  n: number;
  /** Largest distance of an edge from the even grid, in bins. */
  dev: number;
  /** Largest |value| / bin width inside the grid: drives the rounding margin. */
  rel: number;
}

/**
 * Shader parameters for one axis, or null when 32-bit floats cannot bin it reliably: uneven edges,
 * huge or tiny ranges, or bins too narrow for their distance from zero.
 */
function gpuAxis(edges: Float64Array): GpuAxis | null {
  const n = edges.length - 1;
  if (n < 1) return null;
  const e0 = edges[0];
  const eN = edges[n];
  const span = eN - e0;
  if (!(span > 0) || !Number.isFinite(span)) return null;
  const w = span / n;
  const big = Math.max(Math.abs(e0), Math.abs(eN));
  if (big > 1e30 || w < 1e-30 || n / span > 1e30) return null;
  const rel = (big + w) / w;
  if (rel >= 2 ** 20) return null;
  let dev = 0;
  for (let i = 1; i < n; i++) dev = Math.max(dev, Math.abs(edges[i] - (e0 + w * i)) / w);
  if (dev > 1e-3) return null;
  return { o: Math.fround(e0), s: Math.fround(n / span), lo: Math.fround(e0 - w), hi: Math.fround(eN + w), n, dev, rel };
}

/** Whether `binPoints2D` would run on the GPU for these points, grid and options. */
export function usesGpuBinning(device: GpuDevice | null | undefined, count: number, grid: BinGrid2D | BinEdges2D, options: BinPoints2DOptions = {}): boolean {
  const mode = options.mode ?? 'auto';
  if (mode === 'cpu' || !device?.compute || count === 0) return false;
  if (mode === 'auto' && count < (options.gpuThreshold ?? GPU_BINNING_THRESHOLD)) return false;
  const { xEdges, yEdges } = edgesOf(grid);
  if ((xEdges.length - 1) * (yEdges.length - 1) > MAX_GPU_CELLS) return false;
  return !!gpuAxis(xEdges) && !!gpuAxis(yEdges);
}

/** One chunk of points as 32-bit floats, with where x and y sit: `data[i * stride + off]`. */
function chunkData(p: BinPoints2D, start: number, end: number): { data: Float32Array; stride: number; xOff: number; yOff: number } {
  const len = end - start;
  if ('positions' in p) {
    const a = p.positions;
    if (a instanceof Float32Array) return { data: a.subarray(2 * start, 2 * end), stride: 2, xOff: 0, yOff: 1 };
    const data = new Float32Array(2 * len);
    if (ArrayBuffer.isView(a)) data.set((a as unknown as Float64Array).subarray(2 * start, 2 * end));
    else for (let i = 0; i < 2 * len; i++) data[i] = a[2 * start + i];
    return { data, stride: 2, xOff: 0, yOff: 1 };
  }
  // x then y in one buffer: a single upload, read with stride 1.
  const data = new Float32Array(2 * len);
  for (const [arr, off] of [
    [p.x, 0],
    [p.y, len],
  ] as const) {
    if (ArrayBuffer.isView(arr)) data.set((arr as unknown as Float64Array).subarray(start, end), off);
    else for (let i = 0; i < len; i++) data[off + i] = arr[start + i];
  }
  return { data, stride: 1, xOff: 0, yOff: len };
}

/** Bins on the GPU; null when too many points sat near edges for the hand-back buffer (the caller then uses the CPU). */
async function binOnGpu(device: GpuDevice, points: BinPoints2D, e: BinEdges2D, ax: GpuAxis, ay: GpuAxis): Promise<Uint32Array | null> {
  const { n, xAt, yAt } = readers(points);
  const nx = ax.n;
  const ny = ay.n;
  const counts = new Uint32Array(nx * ny);
  const base = 1e-5 + Math.max(ax.dev, ay.dev);
  // Expected share of points near an edge (upper bound: as if every point were inside the grid).
  const near = (a: GpuAxis) => 2 * (base + (2 * a.rel + a.n) * F32_ERR);
  const share = Math.min(1, near(ax) + near(ay));
  const ix = binIndexer(e.xEdges);
  const iy = binIndexer(e.yEdges);
  for (let start = 0; start < n; start += CHUNK) {
    const end = Math.min(n, start + CHUNK);
    const len = end - start;
    const cap = Math.min(len, Math.max(4096, Math.ceil(len * share * 2)));
    const { data, stride, xOff, yOff } = chunkData(points, start, end);
    const params = new ArrayBuffer(64);
    new Float32Array(params, 0, 8).set([ax.o, ax.s, ax.lo, ax.hi, ay.o, ay.s, ay.lo, ay.hi]);
    new Uint32Array(params, 32, 7).set([nx, ny, len, cap, stride, xOff, yOff]);
    new Float32Array(params, 60, 1)[0] = base;
    const [binsBuf, ambBuf] = await device.compute!({
      wgsl: BIN2D_WGSL,
      buffers: [
        { data: new Uint32Array(data.buffer, data.byteOffset, data.length) },
        { byteLength: nx * ny * 4, readback: true },
        { byteLength: (cap + 1) * 4, readback: true },
        { data: new Uint32Array(params), uniform: true },
      ],
      workgroups: [Math.max(1, Math.min(65535, Math.ceil(len / 256)))],
    });
    const bins = new Uint32Array(binsBuf, 0, nx * ny);
    for (let k = 0; k < bins.length; k++) counts[k] += bins[k];
    const amb = new Uint32Array(ambBuf, 0, cap + 1);
    if (amb[0] > cap) return null;
    // Points near an edge: placed exactly, from their original values.
    for (let k = 1; k <= amb[0]; k++) {
      const i = start + amb[k];
      const c = ix(xAt(i));
      if (c < 0) continue;
      const r = iy(yAt(i));
      if (r >= 0) counts[r * nx + c]++;
    }
  }
  return counts;
}

/**
 * Bins points into a grid, on the GPU when `options.mode` and the device allow it (WebGPU compute),
 * else on the CPU. Both give the same integer counts. `grid` is an even grid or explicit edges; the
 * GPU takes (near-)even edges only and falls back to the CPU otherwise, as it does on devices without
 * compute (WebGL2), for grids too fine for 32-bit floats, and if the dispatch fails.
 */
export async function binPoints2D(device: GpuDevice | null | undefined, points: BinPoints2D, grid: BinGrid2D | BinEdges2D, options: BinPoints2DOptions = {}): Promise<BinPoints2DResult> {
  const e = edgesOf(grid);
  if (device?.compute && usesGpuBinning(device, pointCount(points), e, options)) {
    const ax = gpuAxis(e.xEdges)!;
    const ay = gpuAxis(e.yEdges)!;
    try {
      const counts = await binOnGpu(device, points, e, ax, ay);
      if (counts) {
        let total = 0;
        for (let k = 0; k < counts.length; k++) total += counts[k];
        return { counts, nx: ax.n, ny: ay.n, total, backend: 'gpu' };
      }
    } catch {
      // A lost device or a rejected dispatch: the CPU answers instead.
    }
  }
  return binPoints2DSync(points, e);
}

/* ------------------------------------------------------------------ series integration */

/**
 * What a chart may give series that bin: its device, and a way to lay out again when GPU results
 * arrive. Without `relayout` series bin on the CPU (layout is synchronous).
 */
export interface BinningHost {
  device?: GpuDevice | null;
  relayout?: () => void;
}

interface Job {
  sig: string;
  ident: unknown;
  edges: BinEdges2D;
  result?: BinPoints2DResult;
}

const jobs = new WeakMap<object, { latest?: Job; done?: Job }>();

/**
 * Bins for a series layout (synchronous). On the CPU unless the GPU is chosen and the host can lay out
 * again: then the first call starts the GPU job and returns the last finished result for the same data
 * (`stale`), or null; the host lays out again when the job ends, and that call returns it. Results are
 * cached by the identity of `owner` (the series' x array or rows), `ident` (e.g. its y array) and `sig`,
 * so pass new arrays when the data changes.
 * @internal
 */
export function binForLayout(
  owner: object,
  ident: unknown,
  sig: string,
  points: BinPoints2D,
  edges: BinEdges2D,
  options: BinPoints2DOptions,
  host: BinningHost | undefined,
): (BinPoints2DResult & { edges: BinEdges2D; stale?: boolean }) | null {
  const device = host?.device;
  const n = pointCount(points);
  if (!host?.relayout || !usesGpuBinning(device, n, edges, options)) return { ...binPoints2DSync(points, edges), edges };
  let slot = jobs.get(owner);
  if (!slot) jobs.set(owner, (slot = {}));
  const cur = slot.latest;
  if (cur && cur.sig === sig && cur.ident === ident) {
    if (cur.result) return { ...cur.result, edges: cur.edges };
  } else {
    const job: Job = { sig, ident, edges };
    slot.latest = job;
    const relayout = host.relayout;
    void binPoints2D(device, points, edges, options).then((result) => {
      job.result = result;
      if (slot!.latest !== job) return;
      slot!.done = job;
      relayout();
    });
  }
  const done = slot.done;
  return done?.result ? { ...done.result, edges: done.edges, stale: true } : null;
}

/* ------------------------------------------------------------------ Web Worker */

/**
 * Worker copy of `binIndexer` and the CPU loop of `binPoints2DSync` (the worker runs from a blob, so it
 * cannot import this module). Keep both in step; a test compares them.
 * @internal
 */
export const BIN_WORKER_SRC = `
function indexer(edges) {
  const nb = edges.length - 1;
  if (nb < 1) return () => -1;
  const e0 = edges[0], eN = edges[nb], w = (eN - e0) / nb;
  let uniform = true;
  for (let i = 1; i < nb && uniform; i++) if (Math.abs(edges[i] - e0 - w * i) > Math.abs(w) * 1e-6) uniform = false;
  const scale = nb / (eN - e0);
  return (v) => {
    if (!(v >= e0 && v <= eN)) return -1;
    if (uniform) {
      let k = Math.floor((v - e0) * scale);
      if (k >= nb) k = nb - 1;
      if (k < nb - 1 && v >= edges[k + 1]) k++;
      else if (k > 0 && v < edges[k]) k--;
      return k;
    }
    let a = 0, b = nb;
    while (a < b) { const m = (a + b) >>> 1; if (edges[m + 1] <= v) a = m + 1; else b = m; }
    return a >= nb ? nb - 1 : a;
  };
}
let xs = null, ys = null;
self.onmessage = (e) => {
  const m = e.data;
  if (m.positions) { xs = m.positions; ys = null; return; }
  if (m.x) { xs = m.x; ys = m.y; return; }
  const { id, xEdges, yEdges } = m;
  const nx = Math.max(0, xEdges.length - 1), ny = Math.max(0, yEdges.length - 1);
  const counts = new Uint32Array(nx * ny);
  let total = 0;
  if (xs && nx && ny) {
    const ix = indexer(xEdges), iy = indexer(yEdges);
    const n = ys ? Math.min(xs.length, ys.length) : xs.length >> 1;
    for (let i = 0; i < n; i++) {
      const c = ix(ys ? xs[i] : xs[2 * i]);
      if (c < 0) continue;
      const r = iy(ys ? ys[i] : xs[2 * i + 1]);
      if (r < 0) continue;
      counts[r * nx + c]++;
      total++;
    }
  }
  self.postMessage({ id, counts, total, nx, ny }, [counts.buffer]);
};
`;

const copyOf = (a: ArrayLike<number>): ArrayLike<number> => (a instanceof Float32Array || a instanceof Float64Array ? a.slice() : Float64Array.from(a));

export interface BinningWorker {
  /** Bins the worker's copy of the points (same counts as `binPoints2DSync`). */
  bin(grid: BinGrid2D | BinEdges2D): Promise<BinPoints2DResult>;
  /** Stops the worker; jobs still running reject, so callers never wait forever. */
  terminate(): void;
}

/**
 * A Web Worker that keeps its own copy of the points and bins them on request, off the main thread
 * (for re-binning on every pan or zoom without a compute-capable GPU). Without Worker support, or if
 * the worker cannot start (a Content-Security-Policy that blocks blob: workers), it bins on the main
 * thread instead. The worker copies the points when created: make a new one when they change.
 */
export function createBinningWorker(points: BinPoints2D): BinningWorker {
  let worker: Worker | null = null;
  if (typeof Worker !== 'undefined') {
    let url = '';
    try {
      url = URL.createObjectURL(new Blob([BIN_WORKER_SRC], { type: 'text/javascript' }));
      worker = new Worker(url);
    } catch {
      worker = null;
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }
  let seq = 0;
  const pending = new Map<number, { resolve: (r: BinPoints2DResult) => void; reject: (err: Error) => void; grid: BinEdges2D }>();
  const fail = () => {
    worker?.terminate();
    worker = null;
    const waiting = [...pending.values()];
    pending.clear();
    for (const p of waiting) p.resolve(binPoints2DSync(points, p.grid));
  };
  if (worker) {
    worker.onmessage = (e: MessageEvent<{ id: number; counts: Uint32Array; total: number; nx: number; ny: number }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      p.resolve({ counts: e.data.counts, total: e.data.total, nx: e.data.nx, ny: e.data.ny, backend: 'cpu' });
    };
    worker.onerror = (e) => {
      e.preventDefault?.();
      fail();
    };
    // The worker gets its own copy (typed arrays keep their type, so the values are the same).
    worker.postMessage('positions' in points ? { positions: copyOf(points.positions) } : { x: copyOf(points.x), y: copyOf(points.y) });
  }
  let stopped = false;
  return {
    bin(grid) {
      const e = edgesOf(grid);
      if (stopped) return Promise.reject(new Error('Binning worker terminated'));
      if (!worker) return Promise.resolve(binPoints2DSync(points, e));
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, grid: e });
        worker!.postMessage({ id, xEdges: e.xEdges, yEdges: e.yEdges });
      });
    },
    terminate() {
      stopped = true;
      worker?.terminate();
      worker = null;
      for (const p of pending.values()) p.reject(new Error('Binning worker terminated'));
      pending.clear();
    },
  };
}
