import { describe, expect, it } from 'vitest';
import { trend } from '../data/regression';

describe('logarithmic and power trendlines fit raw x', () => {
  it('recovers y = ln x exactly', () => {
    const pts = [1, 2, 3, 4, 6, 8, 10].map((x) => ({ x, y: Math.log(x) }));
    const fit = trend(pts, 'logarithmic');
    expect(Math.abs(fit.at!(5) - 1.6094379124341003)).toBeLessThan(1e-9);
    expect(Math.abs(fit.at!(20) - 2.995732273553991)).toBeLessThan(1e-9);
  });

  it('recovers y = a + b ln x with an offset and skips x <= 0', () => {
    const pts = [-2, 0, 1, 3, 9, 27].map((x) => ({ x, y: x > 0 ? 4 + 2 * Math.log(x) : 1000 }));
    const fit = trend(pts, 'logarithmic');
    expect(fit.at!(5)).toBeCloseTo(4 + 2 * Math.log(5), 9);
  });

  it('recovers y = 3 x^2 exactly and skips x <= 0 or y <= 0', () => {
    const pts = [1, 2, 3, 4, 7].map((x) => ({ x, y: 3 * x * x }));
    pts.push({ x: 0, y: 5 }, { x: 6, y: -1 }, { x: -1, y: 3 });
    const fit = trend(pts, 'power');
    expect(Math.abs(fit.at!(5) - 75)).toBeLessThan(1e-9);
    expect(Math.abs(fit.at!(10) - 300)).toBeLessThan(1e-8);
  });

  it('keeps the return shape when too few points are usable', () => {
    const fit = trend([{ x: 0, y: 1 }, { x: -1, y: 2 }, { x: 2, y: 3 }], 'logarithmic');
    expect(fit.at).toBeUndefined();
    expect(fit.points).toEqual([{ x: 2, y: 3 }]);
  });
});
