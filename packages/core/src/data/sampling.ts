/**
 * Downsampling for x-sorted series. All functions return the indices of the
 * points to keep (always including the first and last point), so callers can
 * keep their original records and keys.
 */
export type SamplingMethod = 'none' | 'auto' | 'lttb' | 'minmax' | 'm4';

/** Largest-Triangle-Three-Buckets: preserves visual shape with `threshold` points. */
export function lttb(xs: ArrayLike<number>, ys: ArrayLike<number>, threshold: number): number[] {
  const n = xs.length;
  if (threshold >= n || threshold < 3) return Array.from({ length: n }, (_, i) => i);
  const out = [0];
  const every = (n - 2) / (threshold - 2);
  let a = 0;
  for (let i = 0; i < threshold - 2; i++) {
    const avgStart = Math.floor((i + 1) * every) + 1;
    const avgEnd = Math.min(n, Math.floor((i + 2) * every) + 1);
    let ax = 0;
    let ay = 0;
    for (let j = avgStart; j < avgEnd; j++) {
      ax += xs[j];
      ay += ys[j];
    }
    const len = Math.max(1, avgEnd - avgStart);
    ax /= len;
    ay /= len;
    const rs = Math.floor(i * every) + 1;
    const re = Math.floor((i + 1) * every) + 1;
    let best = -1;
    let next = rs;
    for (let j = rs; j < re; j++) {
      const area = Math.abs((xs[a] - ax) * (ys[j] - ys[a]) - (xs[a] - xs[j]) * (ay - ys[a]));
      if (area > best) {
        best = area;
        next = j;
      }
    }
    out.push(next);
    a = next;
  }
  out.push(n - 1);
  return out;
}

/** Keeps the min and max of each pixel bucket: exact peaks, at most 2 points per bucket. */
export function minmax(xs: ArrayLike<number>, ys: ArrayLike<number>, buckets: number): number[] {
  return bucketed(xs, ys, buckets, false);
}

/** M4: first, min, max and last of each bucket (pixel-exact line rendering). */
export function m4(xs: ArrayLike<number>, ys: ArrayLike<number>, buckets: number): number[] {
  return bucketed(xs, ys, buckets, true);
}

function bucketed(xs: ArrayLike<number>, ys: ArrayLike<number>, buckets: number, withEnds: boolean): number[] {
  const n = xs.length;
  if (n <= buckets * (withEnds ? 4 : 2)) return Array.from({ length: n }, (_, i) => i);
  const x0 = xs[0];
  const span = xs[n - 1] - x0 || 1;
  const out: number[] = [];
  let b = -1;
  let first = 0;
  let last = 0;
  // Min and max come from finite values only (-1: none yet), so a gap (NaN) cannot hide a bucket's extremes.
  let mn = -1;
  let mx = -1;
  const flush = () => {
    if (b < 0) return;
    // A bucket without finite values keeps its first point (the gap).
    const ext = mn < 0 ? [first] : [mn, mx];
    const set = withEnds ? [first, ...ext, last] : ext;
    for (const i of [...new Set(set)].sort((p, q) => p - q)) out.push(i);
  };
  for (let i = 0; i < n; i++) {
    const bi = Math.min(buckets - 1, Math.floor(((xs[i] - x0) / span) * buckets));
    if (bi !== b) {
      flush();
      b = bi;
      first = i;
      mn = mx = -1;
    }
    last = i;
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

/** Applies a method; 'auto' picks min-max once there are more points than 2 per pixel. */
export function sampleIndices(xs: ArrayLike<number>, ys: ArrayLike<number>, method: SamplingMethod, pixels: number): number[] | null {
  const n = xs.length;
  const m = method === 'auto' ? (n > pixels * 2 ? 'minmax' : 'none') : method;
  if (m === 'none' || n < 4) return null;
  const buckets = Math.max(2, Math.round(pixels));
  if (m === 'lttb') return lttb(xs, ys, buckets * 2);
  if (m === 'm4') return m4(xs, ys, buckets);
  return minmax(xs, ys, buckets);
}

type Column = Float32Array | Float64Array;

/**
 * Samples a series with gaps: every defined run (consecutive finite `ys`) is sampled on its own, with
 * its share of `pixels` (by x span), so gaps stay gaps and dense runs still get decimated. Each gap
 * keeps one index (its first non-finite point) as a break marker. `xs` must be sorted. Returns null
 * when nothing was dropped.
 */
export function sampleDefinedRuns(xs: Column, ys: Column, method: SamplingMethod, pixels: number): number[] | null {
  const n = xs.length;
  if (method === 'none' || n < 4) return null;
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++)
    if (Number.isFinite(ys[i])) {
      if (first < 0) first = i;
      last = i;
    }
  if (first < 0) return null;
  // No gaps: one run (the common case keeps exactly the old behaviour).
  let gaps = false;
  for (let i = 0; i < n && !gaps; i++) if (!Number.isFinite(ys[i])) gaps = true;
  if (!gaps) return sampleIndices(xs, ys, method, pixels);
  const span = xs[last] - xs[first];
  const out: number[] = [];
  let dropped = false;
  let i = 0;
  while (i < n) {
    if (!Number.isFinite(ys[i])) {
      out.push(i);
      while (i < n && !Number.isFinite(ys[i])) i++;
      continue;
    }
    let j = i;
    while (j < n && Number.isFinite(ys[j])) j++;
    const runPx = span > 0 ? (pixels * (xs[j - 1] - xs[i])) / span : 0;
    const sub = j - i >= 4 ? sampleIndices(xs.subarray(i, j), ys.subarray(i, j), method, Math.max(1, runPx)) : null;
    if (sub) {
      if (sub.length < j - i) dropped = true;
      for (const k of sub) out.push(i + k);
    } else for (let k = i; k < j; k++) out.push(k);
    i = j;
  }
  // Nothing sampled: keep every point (and every gap point) as before.
  return dropped ? out : null;
}

/** First index in `xs[lo, hi)` (sorted ascending) whose value is `>= v` (`hi` when none). */
export function lowerBound(xs: ArrayLike<number>, v: number, lo = 0, hi = xs.length): number {
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (xs[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Bucket boundaries for per-pixel-column sampling of a sorted x column: `edges` are the data x values
 * at the pixel column borders, ascending (`columns + 1` of them). Returns `columns + 3` start indices
 * (`columns + 2` buckets over `[i0, i1)`): bucket 0 holds the points left of the first edge, buckets
 * 1..columns the pixel columns, and the last bucket the points right of the last edge.
 */
export function columnStarts(xs: ArrayLike<number>, edges: ArrayLike<number>, i0: number, i1: number): Uint32Array {
  const m = edges.length;
  const starts = new Uint32Array(m + 2);
  starts[0] = i0;
  let lo = i0;
  for (let c = 0; c < m; c++) {
    lo = lowerBound(xs, edges[c], lo, i1);
    starts[c + 1] = lo;
  }
  starts[m + 1] = i1;
  return starts;
}

/**
 * Min-max (or M4 with `withEnds`) per bucket of one y column, buckets given by `starts` (from
 * {@link columnStarts}). Non-finite values break the line: the bucket is flushed and `-1 - i` marks
 * the gap. Appends to `out` and returns it. Indices come out in ascending order.
 */
export function bucketMinMax(ys: ArrayLike<number>, starts: ArrayLike<number>, withEnds = false, out: number[] = []): number[] {
  const nb = starts.length - 1;
  let gapOpen = false;
  for (let b = 0; b < nb; b++) {
    const s = starts[b];
    const e = starts[b + 1];
    if (s >= e) continue;
    let mn = -1;
    let mx = -1;
    let firstI = -1;
    let lastI = -1;
    const flush = () => {
      if (mn < 0) return;
      const a = Math.min(mn, mx);
      const z = Math.max(mn, mx);
      if (withEnds && firstI < a) out.push(firstI);
      out.push(a);
      if (z !== a) out.push(z);
      if (withEnds && lastI > z) out.push(lastI);
      mn = mx = firstI = lastI = -1;
    };
    for (let i = s; i < e; i++) {
      const v = ys[i];
      if (!(v - v === 0)) {
        // NaN or ±Infinity: a gap.
        flush();
        if (!gapOpen) out.push(-1 - i);
        gapOpen = true;
        continue;
      }
      gapOpen = false;
      if (firstI < 0) firstI = i;
      lastI = i;
      if (mn < 0 || v < ys[mn]) mn = i;
      if (mx < 0 || v > ys[mx]) mx = i;
    }
    flush();
  }
  return out;
}
