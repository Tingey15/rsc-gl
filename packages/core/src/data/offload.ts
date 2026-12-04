import type { GpuDevice } from '@rsc-gl/gpu';
import { lttb, minmax } from './sampling';

const MINMAX_WGSL = /* wgsl */ `
struct Params { count: u32, buckets: u32, pad0: u32, pad1: u32 };
@group(0) @binding(0) var<storage, read> ys: array<f32>;
@group(0) @binding(1) var<storage, read_write> outIdx: array<u32>;
@group(0) @binding(2) var<uniform> params: Params;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let b = id.x;
  if (b >= params.buckets) { return; }
  let per = f32(params.count) / f32(params.buckets);
  let start = u32(f32(b) * per);
  let end = min(params.count, u32(f32(b + 1u) * per));
  var mn = start;
  var mx = start;
  for (var i = start; i < end; i = i + 1u) {
    let v = ys[i];
    if (v < ys[mn]) { mn = i; }
    if (v > ys[mx]) { mx = i; }
  }
  outIdx[b * 2u] = min(mn, mx);
  outIdx[b * 2u + 1u] = max(mn, mx);
}
`;

/**
 * Min-max decimation on the GPU (WebGPU compute shader): one invocation per
 * pixel bucket. Falls back to the CPU on devices without compute (WebGL2).
 * `ys` must be sorted by an evenly spaced x (time series, sample streams).
 */
export async function gpuMinMaxIndices(device: GpuDevice | null, ys: Float32Array, buckets: number): Promise<{ indices: Uint32Array; backend: 'gpu' | 'cpu' }> {
  const count = ys.length;
  if (count <= buckets * 2 || !device?.compute) {
    const xs = new Float32Array(count).map((_, i) => i);
    return { indices: Uint32Array.from(minmax(xs, ys, buckets)), backend: 'cpu' };
  }
  const params = new Uint32Array([count, buckets, 0, 0]);
  const [out] = await device.compute({
    wgsl: MINMAX_WGSL,
    buffers: [{ data: ys }, { byteLength: buckets * 8, readback: true }, { data: params, uniform: true }],
    workgroups: [Math.ceil(buckets / 64)],
  });
  const pairs = new Uint32Array(out, 0, buckets * 2);
  // Deduplicate (min and max may coincide) while keeping order.
  const res: number[] = [];
  for (let i = 0; i < pairs.length; i++) if (res[res.length - 1] !== pairs[i]) res.push(pairs[i]);
  return { indices: Uint32Array.from(res), backend: 'gpu' };
}

const BUCKETS_WGSL = /* wgsl */ `
struct Params { len: u32, buckets: u32, series: u32, pad: u32 };
@group(0) @binding(0) var<storage, read> ys: array<f32>;
@group(0) @binding(1) var<storage, read> starts: array<u32>;
@group(0) @binding(2) var<storage, read_write> outIdx: array<u32>;
@group(0) @binding(3) var<uniform> params: Params;

// NaN and +-Infinity have every exponent bit set (comparisons with NaN may be optimized away).
fn isFinite(v: f32) -> bool { return (bitcast<u32>(v) & 0x7f800000u) != 0x7f800000u; }

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let b = id.x;
  let s = id.y;
  if (b >= params.buckets || s >= params.series) { return; }
  let base = s * params.len;
  let o = (s * params.buckets + b) * 2u;
  var mn = 0xffffffffu;
  var mx = 0xffffffffu;
  for (var i = starts[b]; i < starts[b + 1u]; i = i + 1u) {
    let v = ys[base + i];
    if (!isFinite(v)) {
      outIdx[o] = 0xfffffffeu;
      outIdx[o + 1u] = 0xfffffffeu;
      return;
    }
    if (mn == 0xffffffffu || v < ys[base + mn]) { mn = i; }
    if (mx == 0xffffffffu || v > ys[base + mx]) { mx = i; }
  }
  outIdx[o] = min(mn, mx);
  outIdx[o + 1u] = select(max(mn, mx), 0xffffffffu, mx == 0xffffffffu);
}
`;

/** Bucket result markers of {@link gpuBucketMinMax}. */
export const GPU_BUCKET_EMPTY = 0xffffffff;
export const GPU_BUCKET_GAP = 0xfffffffe;

/** Largest storage buffer one dispatch uses (floats); bigger batches are split by series. */
const MAX_FLOATS = 24 * 1024 * 1024;

/**
 * Batched min-max on the GPU for many y columns sharing one bucketing (series that share an x column):
 * `ys` holds `series` columns of `len` values back to back, `starts` the `buckets + 1` bucket
 * boundaries (indices into each column). Resolves with `series * buckets` (min, max) index pairs, in
 * ascending order per pair; {@link GPU_BUCKET_EMPTY} marks empty buckets and {@link GPU_BUCKET_GAP}
 * buckets holding a non-finite value (redo those on the CPU, where gaps break the line).
 * Null when the device has no compute.
 * @internal
 */
export async function gpuBucketMinMax(device: GpuDevice | null, ys: Float32Array, len: number, series: number, starts: Uint32Array): Promise<Uint32Array | null> {
  if (!device?.compute || len <= 0 || series <= 0) return null;
  const buckets = starts.length - 1;
  const out = new Uint32Array(series * buckets * 2);
  // Within the storage buffer size and the 65,535 workgroups per dimension.
  const per = Math.max(1, Math.min(65535, Math.floor(MAX_FLOATS / len)));
  for (let s0 = 0; s0 < series; s0 += per) {
    const count = Math.min(per, series - s0);
    const params = new Uint32Array([len, buckets, count, 0]);
    const [res] = await device.compute({
      wgsl: BUCKETS_WGSL,
      buffers: [{ data: ys.subarray(s0 * len, (s0 + count) * len) }, { data: starts }, { byteLength: count * buckets * 8, readback: true }, { data: params, uniform: true }],
      workgroups: [Math.ceil(buckets / 64), count],
    });
    out.set(new Uint32Array(res, 0, count * buckets * 2), s0 * buckets * 2);
  }
  return out;
}

/* ---------------------------------------------------------------- worker */

/**
 * Worker copy of `sampling.ts` (`minmax` buckets by x and keeps the first and last point; `lttb`): the worker
 * runs from a blob, so it cannot import the module. Keep both in step; a test compares them.
 * @internal
 */
export const WORKER_SRC = `
function minmax(xs, ys, buckets) {
  const n = xs.length;
  if (n <= buckets * 2) return Array.from({ length: n }, (_, i) => i);
  const x0 = xs[0], span = xs[n - 1] - x0 || 1, out = [];
  let b = -1, first = 0, mn = -1, mx = -1;
  const flush = () => {
    if (b < 0) return;
    const set = mn < 0 ? [first] : [mn, mx];
    for (const i of [...new Set(set)].sort((p, q) => p - q)) out.push(i);
  };
  for (let i = 0; i < n; i++) {
    const bi = Math.min(buckets - 1, Math.floor(((xs[i] - x0) / span) * buckets));
    if (bi !== b) { flush(); b = bi; first = i; mn = mx = -1; }
    const y = ys[i];
    if (!Number.isFinite(y)) continue;
    if (mn < 0 || y < ys[mn]) mn = i;
    if (mx < 0 || y > ys[mx]) mx = i;
  }
  flush();
  if (out[0] !== 0) out.unshift(0);
  if (out[out.length - 1] !== n - 1) out.push(n - 1);
  return out;
}
function lttb(xs, ys, threshold) {
  const n = xs.length;
  if (threshold >= n || threshold < 3) return Array.from({ length: n }, (_, i) => i);
  const out = [0]; const every = (n - 2) / (threshold - 2); let a = 0;
  for (let i = 0; i < threshold - 2; i++) {
    const as = Math.floor((i + 1) * every) + 1, ae = Math.min(n, Math.floor((i + 2) * every) + 1);
    let ax = 0, ay = 0; for (let j = as; j < ae; j++) { ax += xs[j]; ay += ys[j]; }
    const len = Math.max(1, ae - as); ax /= len; ay /= len;
    const rs = Math.floor(i * every) + 1, re = Math.floor((i + 1) * every) + 1;
    let best = -1, next = rs;
    for (let j = rs; j < re; j++) { const area = Math.abs((xs[a] - ax) * (ys[j] - ys[a]) - (xs[a] - xs[j]) * (ay - ys[a])); if (area > best) { best = area; next = j; } }
    out.push(next); a = next;
  }
  out.push(n - 1); return out;
}
self.onmessage = (e) => {
  const { id, xs, ys, method, buckets } = e.data;
  const idx = method === 'lttb' ? lttb(xs, ys, buckets * 2) : minmax(xs, ys, buckets);
  const out = Uint32Array.from(idx);
  self.postMessage({ id, out }, [out.buffer]);
};
`;

type Method = 'minmax' | 'lttb';
type Arr = Float32Array | Float64Array;

/** The same decimation on the main thread (no Worker support, or the worker failed). */
const onMainThread = (xs: Arr, ys: Arr, method: Method, buckets: number): Uint32Array =>
  Uint32Array.from(method === 'lttb' ? lttb(xs, ys, buckets * 2) : minmax(xs, ys, buckets));

interface Pending {
  resolve: (v: Uint32Array) => void;
  xs: Arr;
  ys: Arr;
  method: Method;
  buckets: number;
}

let worker: Worker | null = null;
/** Set once the worker could not be created or failed (e.g. a CSP that blocks blob: workers): stay on the main thread. */
let workerBroken = false;
let seq = 0;
const pending = new Map<number, Pending>();

/** Gives up on the worker: every waiting request is answered on the main thread. */
function failWorker(): void {
  workerBroken = true;
  try {
    worker?.terminate();
  } catch {
    /* already gone */
  }
  worker = null;
  const waiting = [...pending.values()];
  pending.clear();
  for (const p of waiting) p.resolve(onMainThread(p.xs, p.ys, p.method, p.buckets));
}

function startWorker(): Worker | null {
  if (worker) return worker;
  let url = '';
  try {
    url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = (e: MessageEvent<{ id: number; out: Uint32Array }>) => {
      const p = pending.get(e.data?.id);
      if (!p) return;
      pending.delete(e.data.id);
      p.resolve(e.data.out);
    };
    w.onerror = (e) => {
      e.preventDefault?.();
      failWorker();
    };
    w.onmessageerror = () => failWorker();
    worker = w;
    return w;
  } catch {
    if (url) URL.revokeObjectURL(url);
    workerBroken = true;
    return null;
  }
}

/**
 * Decimates in a Web Worker so huge datasets never block the main thread. `minmax` buckets by x and keeps
 * the first and last point, and `lttb` keeps `buckets * 2` points, exactly as `sampleIndices` does. Without
 * Worker support, or when the worker cannot start or fails (a Content-Security-Policy that blocks blob:
 * workers, for example), the same algorithm runs on the main thread, so the promise always settles.
 * The input arrays are copied (pass copies you don't need, or slices).
 */
export function decimateInWorker(xs: Arr, ys: Arr, method: Method, buckets: number): Promise<Uint32Array> {
  const w = typeof Worker === 'undefined' || workerBroken ? null : startWorker();
  if (!w) return Promise.resolve(onMainThread(xs, ys, method, buckets));
  const id = ++seq;
  return new Promise((resolve) => {
    pending.set(id, { resolve, xs, ys, method, buckets });
    try {
      w.postMessage({ id, xs, ys, method, buckets });
    } catch {
      // Data the worker cannot receive: answer this request here and keep the worker for the next.
      pending.delete(id);
      resolve(onMainThread(xs, ys, method, buckets));
    }
  });
}
