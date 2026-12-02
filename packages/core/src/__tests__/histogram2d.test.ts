import { describe, expect, it } from 'vitest';
import { binValues2D, histogram2dSeries } from '../series/histogram2d';

const ctx = () => {
  let i = 0;
  return { nextColor: () => '#3b6fe0', scheme: 'light' as const, nextIndex: () => i++, isHidden: () => false, axisData: () => undefined };
};

describe('2D histogram', () => {
  it('counts pairs into a row-major grid', () => {
    const xs = [0.5, 1.5, 1.5, 2.5, 9];
    const ys = [0.5, 0.5, 1.5, 1.5, 9];
    const b = binValues2D(xs, ys, { bins: [0, 1, 2, 3], nice: false });
    // Explicit edges, widened to the data's extent (as in the 1D histogram) so no value is lost.
    expect(Array.from(b.xEdges)).toEqual([0, 1, 2, 3, 9]);
    expect(b.counts.length).toBe(16);
    expect(b.total).toBe(5);
    // Row-major: counts[iy * nx + ix].
    expect(b.counts[0 * 4 + 0]).toBe(1);
    expect(b.counts[0 * 4 + 1]).toBe(1);
    expect(b.counts[1 * 4 + 1]).toBe(1);
    expect(b.counts[1 * 4 + 2]).toBe(1);
    expect(b.counts[3 * 4 + 3]).toBe(1);
  });

  it('respects explicit domains and ignores values outside them', () => {
    const b = binValues2D([1, 2, 3, 50], [1, 2, 3, 50], { binsX: 3, binsY: 3, domainX: [0, 3], domainY: [0, 3] });
    expect(b.total).toBe(3);
    expect(b.counts.reduce((a, c) => a + c, 0)).toBe(3);
  });

  it('bins 1M pairs quickly with no per-value objects', () => {
    const n = 1_000_000;
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      xs[i] = (i * 7919) % 1000;
      ys[i] = (i * 104729) % 1000;
    }
    const t0 = performance.now();
    const b = binValues2D(xs, ys, { bins: 50 });
    expect(b.total).toBe(n);
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it('builds one point per non-empty cell with shares and densities', () => {
    const [s] = histogram2dSeries.normalize(
      { type: 'histogram2d', x: [0.5, 0.5, 1.5], y: [0.5, 0.5, 1.5], bins: [0, 1, 2], nice: false } as never,
      ctx() as never,
    );
    expect(s.points.length).toBe(2);
    const top = s.points.find((p) => p.y === 2)!;
    expect(top.datum).toMatchObject({ x0: 0, x1: 1, y0: 0, y1: 1, count: 2 });
    expect((top.datum as { share: number }).share).toBeCloseTo(2 / 3);
    const pct = histogram2dSeries.normalize(
      { type: 'histogram2d', x: [0.5, 0.5, 1.5], y: [0.5, 0.5, 1.5], bins: [0, 1, 2], nice: false, normalize: 'percent' } as never,
      ctx() as never,
    )[0];
    expect(Math.max(...pct.points.map((p) => p.y ?? 0))).toBeCloseTo(2 / 3);
  });

  it('reads rows through xField / yField and keeps empty cells on request', () => {
    const rows = [
      { age: 21, income: 30 },
      { age: 22, income: 31 },
    ];
    const [s] = histogram2dSeries.normalize(
      { type: 'histogram2d', data: rows, xField: 'age', yField: 'income', bins: 2, nice: false, showEmpty: true } as never,
      ctx() as never,
    );
    expect(s.points.length).toBe(4);
    expect(s.points.reduce((a, p) => a + ((p.datum as { count: number }).count ?? 0), 0)).toBe(2);
  });

  it('describes cells for screen readers', () => {
    const [s] = histogram2dSeries.normalize({ type: 'histogram2d', x: [0.5], y: [0.5], bins: [0, 1], nice: false, label: 'Count' } as never, ctx() as never);
    const f = { number: (v: number, fmt?: string) => (fmt === '.1%' ? `${Math.round(v * 1000) / 10}%` : String(v)) };
    expect(histogram2dSeries.describeItem!(s as never, s.points[0], f as never)).toBe('x 0 to 1, y 0 to 1: 1 value (100%)');
  });
});
