import { describe, expect, it } from 'vitest';
import { affineOf, GridIndex } from '../series/scatter';
import { createScale } from '../scales/scales';

function brute(xs: Float32Array, ys: Float32Array, n: number, x: number, y: number, r: number, sx = 1, sy = 1) {
  let best = -1;
  let bd = r * r;
  for (let i = 0; i < n; i++) {
    const d = ((xs[i] - x) * sx) ** 2 + ((ys[i] - y) * sy) ** 2;
    if (d <= bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

describe('scatter grid index', () => {
  const n = 5000;
  const xs = new Float32Array(n);
  const ys = new Float32Array(n);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n; i++) {
    xs[i] = rnd() * 600;
    ys[i] = rnd() * 400;
  }

  it('finds the same nearest point as a full scan', () => {
    const index = new GridIndex(xs, ys, n, -20, -20, 640, 440);
    for (let k = 0; k < 200; k++) {
      const x = rnd() * 600;
      const y = rnd() * 400;
      expect(index.nearest(x, y, 24)?.i ?? -1).toBe(brute(xs, ys, n, x, y, 24));
    }
  });

  it('measures distances in screen pixels when the index space is scaled', () => {
    // Index space zoomed 4x on x and 0.5x on y (a scatter keeping its buffer across a zoom).
    const index = new GridIndex(xs, ys, n, -20, -20, 640, 440, 16 / 4, 16 / 0.5);
    for (let k = 0; k < 200; k++) {
      const x = rnd() * 600;
      const y = rnd() * 400;
      const hit = index.nearest(x, y, 24, 4, 0.5);
      expect(hit?.i ?? -1).toBe(brute(xs, ys, n, x, y, 24, 4, 0.5));
      if (hit) expect(hit.d).toBeLessThanOrEqual(24);
    }
  });

  it('ignores points outside the indexed area and empty input', () => {
    const index = new GridIndex(new Float32Array([1e6, 5]), new Float32Array([1e6, 5]), 2, 0, 0, 100, 100);
    expect(index.nearest(5, 5, 10)?.i).toBe(1);
    expect(new GridIndex(new Float32Array(0), new Float32Array(0), 0, 0, 0, 100, 100).nearest(5, 5, 10)).toBeNull();
  });
});

describe('affine axis maps', () => {
  it('match the scale for linear, time and log axes, and are absent for pow and categories', () => {
    const lin = createScale({ type: 'linear', domain: [-5, 20], range: [300, 10], domainLimit: 'strict' });
    const m = affineOf(lin)!;
    for (const v of [-5, 0, 7.5, 20]) expect(m.a * v + m.b).toBeCloseTo(lin.map(v), 6);
    const time = createScale({ type: 'utc', domain: [Date.UTC(2024, 0, 1), Date.UTC(2024, 5, 1)], range: [0, 500] });
    const t = affineOf(time)!;
    const mid = Date.UTC(2024, 2, 3);
    expect(t.a * mid + t.b).toBeCloseTo(time.map(mid), 4);
    const log = createScale({ type: 'log', domain: [1, 1000], range: [0, 300] });
    const l = affineOf(log)!;
    expect(l.log).toBe(true);
    expect(l.a * Math.log(31.6) + l.b).toBeCloseTo(log.map(31.6), 6);
    expect(affineOf(createScale({ type: 'pow', domain: [0, 10], range: [0, 100] }))).toBeNull();
    expect(affineOf(createScale({ type: 'band', domain: ['a', 'b'], range: [0, 100] }))).toBeNull();
  });
});
