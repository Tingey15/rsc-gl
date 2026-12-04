import { describe, expect, it } from 'vitest';
import { appendPositions, appendToSeries, appendTyped, appendValues, appendedCount } from '../data/append';

describe('ring buffer appends', () => {
  it('wraps around and always returns the newest maxPoints in order', () => {
    let pos = new Float64Array([0, 0]);
    const max = 5;
    for (let i = 1; i <= 23; i++) {
      // Batches of 1 to 3 points, so the writes straddle the ring end in every possible way.
      const batch: number[] = [];
      for (let k = 0; k < (i % 3) + 1; k++) batch.push(i * 10 + k, -(i * 10 + k));
      pos = appendPositions(pos, batch, max);
      expect(pos.length).toBeLessThanOrEqual(max * 2);
      expect(appendedCount(pos)).toBe(Math.min(batch.length, max * 2));
      for (let j = 0; j < pos.length; j += 2) expect(pos[j + 1] + pos[j]).toBe(0);
    }
    // The model: every value ever appended, last 5 points.
    const all: number[] = [0, 0];
    for (let i = 1; i <= 23; i++) for (let k = 0; k < (i % 3) + 1; k++) all.push(i * 10 + k, -(i * 10 + k));
    expect([...pos]).toEqual(all.slice(all.length - max * 2));
  });

  it('keeps only the newest values when one append is larger than maxPoints', () => {
    const out = appendTyped(new Float32Array([1, 2, 3]), [4, 5, 6, 7, 8, 9], 4);
    expect(out).toBeInstanceOf(Float32Array);
    expect([...out]).toEqual([6, 7, 8, 9]);
    expect([...appendTyped(out, [10], 4)]).toEqual([7, 8, 9, 10]);
  });

  it('streaming into a 1M-point window costs O(appended), not O(kept)', () => {
    const n = 1_000_000;
    let pos = appendPositions(new Float64Array(n * 2), [], n);
    const t = performance.now();
    for (let i = 0; i < 1_000; i++) pos = appendPositions(pos, [i, i], n);
    const ms = performance.now() - t;
    // Copying 16 MB a call would take seconds for 1,000 calls.
    expect(ms).toBeLessThan(200);
    expect(pos.length).toBe(n * 2);
    expect(pos[pos.length - 2]).toBe(999);
    expect(pos[pos.length - 2000]).toBe(0);
  });

  it('a stale view starts over with a copy; unbounded appends grow without copying everything each time', () => {
    const a = appendTyped(new Float64Array([1, 2]), [3], Infinity);
    const b = appendTyped(a, [4], Infinity);
    expect([...b]).toEqual([1, 2, 3, 4]);
    // Appending to the older view again does not corrupt the newer one.
    const c = appendTyped(a, [9], Infinity);
    expect([...c]).toEqual([1, 2, 3, 9]);
    expect([...b]).toEqual([1, 2, 3, 4]);
    expect(appendedCount(new Float64Array(3))).toBe(0);
  });

  it('appendValues copies only the kept rows', () => {
    expect(appendValues([1, 2, 3], [4, 5], 4)).toEqual([2, 3, 4, 5]);
    expect(appendValues([1, 2], [3, 4, 5, 6], 3)).toEqual([4, 5, 6]);
    expect(appendValues(undefined, [1], 0)).toEqual([]);
  });

  it('streams line columns (shared x, several y columns) through rings', () => {
    const s = { columns: { x: new Float64Array([0, 1, 2]), y: [new Float32Array([10, 11, 12]), new Float32Array([20, 21, 22])] } };
    const toX = appendToSeries(s, [[13, 14], [23, 24]], [3, 4], 4);
    expect(toX).toBe(true);
    expect([...s.columns.x]).toEqual([1, 2, 3, 4]);
    expect([...(s.columns.y[0] as Float32Array)]).toEqual([11, 12, 13, 14]);
    expect([...(s.columns.y[1] as Float32Array)]).toEqual([21, 22, 23, 24]);
    const one = { columns: { x: [0, 1], y: new Float64Array([5, 6]) } };
    appendToSeries(one, [7], [2], 2);
    expect(one.columns.x).toEqual([1, 2]);
    expect([...one.columns.y]).toEqual([6, 7]);
    const rows = { data: [{ a: 1 }] as unknown[] };
    expect(appendToSeries(rows, [{ a: 2 }], [9], 5)).toBe(false);
    expect(rows.data).toEqual([{ a: 1 }, { a: 2 }]);
  });
});
