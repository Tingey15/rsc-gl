import { describe, expect, it } from 'vitest';
import { appendPositions, appendValues } from '../data/append';

describe('appendPositions', () => {
  it('appends to 1M Float64Array points quickly and keeps the array type', () => {
    const n = 1_000_000;
    const base = new Float64Array(n * 2);
    for (let i = 0; i < n; i++) {
      base[i * 2] = 1.7e12 + i - n;
      base[i * 2 + 1] = i;
    }
    const t = performance.now();
    const next = appendPositions(base, [1.7e12 + 5, 1, 1.7e12 + 6, 2]);
    expect(performance.now() - t).toBeLessThan(50);
    expect(next).toBeInstanceOf(Float64Array);
    expect(next.length).toBe(n * 2 + 4);
    expect(next[n * 2]).toBe(1.7e12 + 5);
    expect(next[n * 2 + 2]).toBe(1.7e12 + 6);
    expect(next[n * 2 + 2] - next[n * 2]).toBe(1);
  });

  it('keeps Float32Array input as Float32Array and accepts typed values', () => {
    const next = appendPositions(new Float32Array([1, 2]), new Float32Array([3, 4]));
    expect(next).toBeInstanceOf(Float32Array);
    expect([...next]).toEqual([1, 2, 3, 4]);
  });

  it('trims from the front to maxPoints (x, y pairs)', () => {
    const next = appendPositions(new Float64Array([1, 10, 2, 20, 3, 30]), [4, 40, 5, 50], 3);
    expect([...next]).toEqual([3, 30, 4, 40, 5, 50]);
    // More new points than fit: only the newest are kept.
    expect([...appendPositions(new Float64Array([1, 10]), [2, 20, 3, 30, 4, 40], 2)]).toEqual([3, 30, 4, 40]);
    // The result never shares memory with the input.
    const src = new Float64Array([1, 10, 2, 20]);
    const out = appendPositions(src, [], 1);
    out[0] = 99;
    expect(src[2]).toBe(2);
  });
});

describe('appendValues', () => {
  it('appends and keeps the last maxPoints', () => {
    expect(appendValues([1, 2, 3], [4, 5])).toEqual([1, 2, 3, 4, 5]);
    expect(appendValues([1, 2, 3], [4, 5], 3)).toEqual([3, 4, 5]);
    expect(appendValues(undefined, [{ a: 1 }])).toEqual([{ a: 1 }]);
    expect(appendValues([1], [2, 3, 4], 2)).toEqual([3, 4]);
  });
});
