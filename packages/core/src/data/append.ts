/**
 * Streaming helpers shared by `Chart.appendData` and the worker runtime.
 */

type Positions = Float32Array | Float64Array;

/**
 * Backing store of a streamed typed array. Bounded (`maxPoints`): a mirrored ring of `2 * cap` values in
 * which every slot is written twice (at `j` and `j + cap`), so the newest `count` values are always one
 * contiguous `subarray` and an append costs O(appended), not O(kept). Unbounded: a buffer that doubles
 * as it fills.
 */
interface Ring {
  store: Positions;
  /** Values kept (bounded rings), or 0 for a growing buffer. */
  cap: number;
  /** Next slot to write (bounded) or the length used (growing). */
  head: number;
  count: number;
  /** The view handed out last: appending to anything else starts over with a copy. */
  view: Positions;
  /** Values the last append wrote at the end of `view` (everything before them only shifted). */
  appended: number;
}

const rings = new WeakMap<Positions, Ring>();

/** Writes `src` into slots `[head, head + src.length)` of a mirrored ring (`src.length <= cap`). */
function writeRing(r: Ring, src: ArrayLike<number>): void {
  const cap = r.cap;
  const m = src.length;
  const store = r.store;
  // Physical positions [head, head + m) hold the slots once (head < cap, so they end before 2 * cap) ...
  if (ArrayBuffer.isView(src)) store.set(src as Positions, r.head);
  else for (let k = 0; k < m; k++) store[r.head + k] = src[k];
  // ... and each one has its twin cap away: below cap → +cap, from cap on → -cap.
  const end = r.head + m;
  const firstEnd = Math.min(end, cap);
  if (firstEnd > r.head) store.copyWithin(r.head + cap, r.head, firstEnd);
  if (end > cap) store.copyWithin(Math.max(r.head, cap) - cap, Math.max(r.head, cap), end);
  r.head = end % cap;
  r.count = Math.min(cap, r.count + m);
}

function pushRing(r: Ring, values: ArrayLike<number>): void {
  if (r.cap > 0) {
    const m = values.length;
    // More new values than fit: only the newest cap of them matter.
    const src = m > r.cap ? (ArrayBuffer.isView(values) ? (values as Positions).subarray(m - r.cap) : Array.prototype.slice.call(values, m - r.cap)) : values;
    writeRing(r, src as ArrayLike<number>);
    const start = (r.head - r.count + r.cap) % r.cap;
    r.view = r.store.subarray(start, start + r.count) as Positions;
  } else {
    const need = r.count + values.length;
    if (need > r.store.length) {
      const Ctor = r.store.constructor as new (length: number) => Positions;
      const next = new Ctor(Math.max(need, r.store.length * 2, 64));
      next.set(r.store.subarray(0, r.count));
      r.store = next;
    }
    if (ArrayBuffer.isView(values)) r.store.set(values as Positions, r.count);
    else for (let k = 0; k < values.length; k++) r.store[r.count + k] = values[k];
    r.count = need;
    r.view = r.store.subarray(0, need) as Positions;
  }
  r.appended = Math.min(values.length, r.view.length);
}

/**
 * Appends values to a streamed typed array, keeping the last `maxValues` values (Infinity: all). The
 * first call copies `current` into a ring (or growing buffer); later calls with the array it returned
 * append in O(appended). The result is a view of that backing store: it never shares memory with an
 * array you passed in, but earlier results may be overwritten by later appends (only the newest is valid).
 */
export function appendTyped<T extends Positions>(current: T, values: ArrayLike<number>, maxValues = Infinity): T {
  const cap = Number.isFinite(maxValues) ? Math.max(0, Math.floor(maxValues)) : 0;
  const bounded = Number.isFinite(maxValues);
  let r = rings.get(current);
  if (!r || r.view !== current || (bounded ? r.cap !== cap : r.cap !== 0)) {
    const Ctor = current.constructor as new (length: number) => T;
    if (bounded && cap === 0) return new Ctor(0);
    r = { store: new Ctor(bounded ? cap * 2 : Math.max(64, (current.length + values.length) * 2)), cap, head: 0, count: 0, view: current, appended: 0 };
    if (current.length) pushRing(r, current);
  }
  pushRing(r, values);
  rings.set(r.view, r);
  return r.view as T;
}

/**
 * How many values at the end of `view` (a result of {@link appendTyped} / {@link appendPositions}) the
 * last append wrote; the values before them are the previous contents shifted left by the values
 * dropped from the front. 0 for arrays that did not come from an append. Marks can use this to upload
 * only the appended range when their buffers hold data-space values.
 */
export function appendedCount(view: ArrayLike<number>): number {
  const r = rings.get(view as Positions);
  return r && r.view === view ? r.appended : 0;
}

/**
 * Appends interleaved `[x0, y0, x1, y1, …]` values to scatter `positions`, keeping the last `maxPoints`
 * points. The result has the type of `positions` (a Float64Array keeps full precision for
 * epoch-millisecond x values). Backed by a ring buffer (see {@link appendTyped}): streaming into a
 * window costs O(appended values) per call. Never shares memory with an array you passed in.
 */
export function appendPositions<T extends Positions>(positions: T, values: ArrayLike<number>, maxPoints = Infinity): T {
  return appendTyped(positions, values, Number.isFinite(maxPoints) ? Math.max(0, Math.floor(maxPoints)) * 2 : Infinity);
}

/** Appends values (or rows) to a data array, keeping the last `maxPoints`. One copy. */
export function appendValues<T>(data: readonly T[] | undefined, values: readonly T[], maxPoints = Infinity): T[] {
  const old = data ?? [];
  const max = Math.max(0, Math.floor(maxPoints));
  const drop = old.length + values.length - max;
  if (!(drop > 0)) return old.concat(values);
  // Only the kept rows are copied.
  return drop >= old.length ? values.slice(drop - old.length) : old.slice(drop).concat(values);
}

/**
 * Appends to one column of a typed-array line series (`columns.x` or a `columns.y`), keeping the last
 * `maxPoints` values. Typed arrays stream through a ring buffer; plain arrays are copied once.
 */
export function appendColumn<C extends ArrayLike<number>>(column: C, values: ArrayLike<number>, maxPoints = Infinity): C {
  if (column instanceof Float32Array || column instanceof Float64Array) return appendTyped(column, values, maxPoints) as unknown as C;
  return appendValues(Array.from(column), Array.from(values), maxPoints) as unknown as C;
}

type ColumnList = ArrayLike<number>[];
interface StreamableSeries {
  data?: unknown[];
  positions?: Positions;
  columns?: { x: ArrayLike<number>; y: ArrayLike<number> | ColumnList; labels?: string[] };
}

const isColumnList = (y: unknown): y is ColumnList => Array.isArray(y) && y.length > 0 && typeof y[0] === 'object' && y[0] !== null;

/**
 * Appends to a series' options in place, keeping the last `maxPoints`:
 * - scatter `positions`: `values` are interleaved x, y values;
 * - line `columns`: `values` are the new y values (one array per column when `y` is a list) and `x`
 *   the new x values, all streamed through ring buffers;
 * - otherwise `data`: `values` are values or rows.
 * Returns true when `x` went into the series (columns) rather than to the axis categories.
 */
export function appendToSeries(s: StreamableSeries, values: unknown[], x: unknown[] | undefined, maxPoints = Infinity): boolean {
  if (s.positions) s.positions = appendPositions(s.positions, values as number[], maxPoints);
  else if (s.columns) {
    const c = s.columns;
    const y = isColumnList(c.y) ? c.y.map((col, k) => appendColumn(col, (values[k] ?? []) as number[], maxPoints)) : appendColumn(c.y, values as number[], maxPoints);
    s.columns = { ...c, x: appendColumn(c.x, (x ?? []) as number[], maxPoints), y };
    return true;
  } else s.data = appendValues(s.data, values, maxPoints);
  return false;
}
