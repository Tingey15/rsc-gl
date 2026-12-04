import { describe, expect, it } from 'vitest';
import { getFormatter } from '../format/format';
import { contourSeries, contourThresholds, density2D, isobandTriangles, isolines, strokeTriangles } from '../series/contour';
import { hexbin, hexbinSeries, hexCell, hexCenter, hexCorners, type HexGrid } from '../series/hexbin';
import { renderToSVGString } from '../svg/ssr';

const ctx = () => {
  let i = 0;
  return { nextColor: () => '#3b6fe0', scheme: 'light' as const, nextIndex: () => i++, isHidden: () => false, axisData: () => undefined };
};

/** Point-in-polygon (ray casting) for flat xy pairs. */
function inside(poly: number[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length / 2 - 1; i < poly.length / 2; j = i++) {
    const xi = poly[i * 2];
    const yi = poly[i * 2 + 1];
    const xj = poly[j * 2];
    const yj = poly[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

describe('hexagonal binning', () => {
  const g: HexGrid = { x0: 0, y0: 0, dx: 1, dy: 0.8 };

  it('puts every point in the hexagon drawn around it', () => {
    let s = 7;
    const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let k = 0; k < 4000; k++) {
      const x = r() * 10;
      const y = r() * 8;
      const [c, row] = hexCell(x, y, g);
      const [cx, cy] = hexCenter(c, row, g);
      // Shrink-free test with a tiny tolerance: the point lies in (or on the edge of) its hexagon.
      const poly = hexCorners(cx, cy, { ...g, dx: g.dx * 1.0001, dy: g.dy * 1.0001 });
      expect(inside(poly, x, y)).toBe(true);
    }
  });

  it('offsets odd rows by half a column', () => {
    expect(hexCenter(0, 0, g)).toEqual([0, 0]);
    expect(hexCenter(0, 1, g)).toEqual([0.5, 0.8]);
    expect(hexCell(0.5, 0.8, g)).toEqual([0, 1]);
    expect(hexCell(0.02, 0.01, g)).toEqual([0, 0]);
    // Negative rows (data below the origin) still alternate.
    expect(hexCenter(0, -1, g)).toEqual([0.5, -0.8]);
    expect(hexCell(0.5, -0.8, g)).toEqual([0, -1]);
  });

  it('counts points per hexagon and sums weights', () => {
    const xs = [0, 0.05, 0.1, 5, 5.02];
    const ys = [0, 0.02, 0.03, 4, 4.01];
    const { bins } = hexbin(xs, ys, { radius: [1, 0.8] }, [1, 2, 3, 10, 20]);
    expect(bins.reduce((a, b) => a + b.count, 0)).toBe(5);
    expect(bins.length).toBe(2);
    expect(bins[0]).toMatchObject({ count: 3, sum: 6 });
    expect(bins[1]).toMatchObject({ count: 2, sum: 30 });
  });

  it('normalizes into one point per hexagon with count, sum or mean values', () => {
    const rows = [
      { a: 1, b: 1, w: 4 },
      { a: 1.01, b: 1.01, w: 6 },
      { a: 9, b: 9, w: 1 },
    ];
    const [s] = hexbinSeries.normalize({ type: 'hexbin', data: rows, xField: 'a', yField: 'b', bins: 4 } as never, ctx() as never);
    expect(s.points.map((p) => p.y).sort()).toEqual([1, 2]);
    const [m] = hexbinSeries.normalize({ type: 'hexbin', data: rows, xField: 'a', yField: 'b', bins: 4, aggregate: 'mean', valueField: 'w' } as never, ctx() as never);
    expect(m.points.map((p) => p.y).sort()).toEqual([1, 5]);
  });
});

describe('marching squares', () => {
  it('draws a closed ring around a peak', () => {
    const v = [0, 0, 0, 0, 1, 0, 0, 0, 0];
    const lines = isolines(v, 3, 3, 0.5);
    expect(lines.length).toBe(1);
    expect(lines[0].closed).toBe(true);
    // The four crossings sit halfway along the edges around the center node.
    const pts = [];
    for (let i = 0; i < lines[0].points.length; i += 2) pts.push(`${lines[0].points[i]},${lines[0].points[i + 1]}`);
    expect(pts.sort()).toEqual(['0.5,1', '1,0.5', '1,1.5', '1.5,1']);
  });

  it('interpolates crossings linearly along edges', () => {
    const lines = isolines([0, 4, 0, 4], 2, 2, 1);
    expect(lines.length).toBe(1);
    expect(lines[0].closed).toBe(false);
    expect(lines[0].points).toEqual(expect.arrayContaining([0.25, 0, 0.25, 1]));
  });

  it('resolves saddles by the center value', () => {
    // bl = 1, br = 0, tr = 1, tl = 0: a saddle (case 5) with center 0.5.
    const v = [1, 0, 0, 1];
    // Center (0.5) above 0.4: the high corners join through the middle, the low corners are cut off.
    const high = isolines(v, 2, 2, 0.4);
    expect(high.length).toBe(2);
    // Each line cuts off a low corner: br (1, 0) or tl (0, 1).
    for (const l of high) {
      const [ax, ay, bx, by] = l.points;
      const mid = [(ax + bx) / 2, (ay + by) / 2];
      expect(Math.hypot(mid[0] - 1, mid[1]) < 0.5 || Math.hypot(mid[0], mid[1] - 1) < 0.5).toBe(true);
    }
    // Center (0.5) below 0.6: the high corners are cut off separately.
    const low = isolines(v, 2, 2, 0.6);
    expect(low.length).toBe(2);
    for (const l of low) {
      const [ax, ay, bx, by] = l.points;
      const mid = [(ax + bx) / 2, (ay + by) / 2];
      expect(Math.hypot(mid[0], mid[1]) < 0.5 || Math.hypot(mid[0] - 1, mid[1] - 1) < 0.5).toBe(true);
    }
    // The other diagonal (case 10) mirrors it.
    const other = isolines([0, 1, 1, 0], 2, 2, 0.4);
    for (const l of other) {
      const [ax, ay, bx, by] = l.points;
      const mid = [(ax + bx) / 2, (ay + by) / 2];
      expect(Math.hypot(mid[0], mid[1]) < 0.5 || Math.hypot(mid[0] - 1, mid[1] - 1) < 0.5).toBe(true);
    }
  });

  it('fills bands whose areas add up to the whole grid', () => {
    const nx = 20;
    const ny = 15;
    const v = new Float64Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = Math.sin(i * 0.5) * Math.cos(j * 0.4) + i * 0.05;
    const levels = [-Infinity, -0.5, 0, 0.5, 1];
    const area = (t: Float32Array) => {
      let a = 0;
      for (let i = 0; i < t.length; i += 6) a += Math.abs((t[i + 2] - t[i]) * (t[i + 5] - t[i + 1]) - (t[i + 4] - t[i]) * (t[i + 3] - t[i + 1])) / 2;
      return a;
    };
    let total = 0;
    for (let k = 0; k < levels.length; k++) total += area(isobandTriangles(v, nx, ny, levels[k], levels[k + 1] ?? Infinity));
    expect(total).toBeCloseTo((nx - 1) * (ny - 1), 6);
  });

  it('fills saddle cells consistently with the center rule', () => {
    const v = [1, 0, 0, 1];
    const area = (t: Float32Array) => {
      let a = 0;
      for (let i = 0; i < t.length; i += 6) a += Math.abs((t[i + 2] - t[i]) * (t[i + 5] - t[i + 1]) - (t[i + 4] - t[i]) * (t[i + 3] - t[i + 1])) / 2;
      return a;
    };
    const above = isobandTriangles(v, 2, 2, 0.5, Infinity);
    const below = isobandTriangles(v, 2, 2, -Infinity, 0.5);
    expect(area(above) + area(below)).toBeCloseTo(1, 9);
    // The center (0.5) counts as high, so the high region joins through it: its area is half the cell.
    expect(area(above)).toBeCloseTo(0.5, 9);
  });

  it('picks nice thresholds above the minimum', () => {
    expect(contourThresholds([0, 0.3, 1], 5)).toEqual([0.2, 0.4, 0.6, 0.8, 1]);
    expect(contourThresholds([0, 1], [0.7, 0.2])).toEqual([0.2, 0.7]);
    expect(contourThresholds([2, 2, 2], 5)).toEqual([]);
  });

  it('strokes polylines with a constant vertex count', () => {
    expect(strokeTriangles([0, 0, 10, 0, 10, 10], 2).length).toBe(2 * 6 * 2);
    expect(strokeTriangles([0, 0, 10, 0, 10, 10], 2, true).length).toBe(3 * 6 * 2);
    // Repeated points do not produce NaN.
    expect([...strokeTriangles([0, 0, 0, 0, 5, 5], 1)].every(Number.isFinite)).toBe(true);
  });
});

describe('2D density', () => {
  it('integrates to about 1 and peaks near the cluster', () => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < 400; i++) {
      xs.push(5 + Math.cos(i * 2.4) * (i % 7) * 0.2);
      ys.push(3 + Math.sin(i * 2.4) * (i % 5) * 0.2);
    }
    const g = density2D(xs, ys, { gridSize: 50 });
    const dx = (g.x1 - g.x0) / (g.width - 1);
    const dy = (g.y1 - g.y0) / (g.height - 1);
    let sum = 0;
    let best = 0;
    for (let i = 0; i < g.values.length; i++) {
      sum += g.values[i];
      if (g.values[i] > g.values[best]) best = i;
    }
    expect(sum * dx * dy).toBeCloseTo(1, 2);
    const bx = g.x0 + (best % g.width) * dx;
    const by = g.y0 + Math.floor(best / g.width) * dy;
    expect(Math.abs(bx - 5)).toBeLessThan(0.5);
    expect(Math.abs(by - 3)).toBeLessThan(0.5);
  });
});

describe('hexbin and contour rendering', () => {
  const pts = Array.from({ length: 600 }, (_, i) => ({ x: Math.cos(i) * (i % 13) + 10, y: Math.sin(i * 1.3) * (i % 11) + 20 }));
  const f = getFormatter('en-US');

  it('renders hexagons to SVG without NaN', () => {
    const svg = renderToSVGString({ series: [{ type: 'hexbin', data: pts, bins: 12 } as never], legend: true, animation: false }, { series: [hexbinSeries], width: 500, height: 340 });
    expect(svg).not.toMatch(/NaN|undefined/);
    expect((svg.match(/<path /g) ?? []).length).toBeGreaterThan(20);
  });

  it('renders filled contours and lines to SVG without NaN', () => {
    const svg = renderToSVGString({ series: [{ type: 'contour', data: pts, thresholds: 6 } as never], legend: true, animation: false }, { series: [contourSeries], width: 500, height: 340 });
    expect(svg).not.toMatch(/NaN|undefined/);
    expect((svg.match(/<path /g) ?? []).length).toBeGreaterThanOrEqual(6);
  });

  it('contours a supplied grid and describes its bands', () => {
    const values = Array.from({ length: 100 }, (_, k) => Math.hypot((k % 10) - 4.5, Math.floor(k / 10) - 4.5));
    const [s] = contourSeries.normalize({ type: 'contour', grid: { values, width: 10, height: 10 }, thresholds: [1, 2, 3], label: 'Distance' } as never, ctx() as never);
    expect(s.points.length).toBe(3);
    expect(contourSeries.formatValue!(s as never, s.points[2], f)).toBe('3 and above');
    expect(contourSeries.describeItem!(s as never, s.points[0], f)).toMatch(/^Level 1: distance 1 to 2, /);
    expect(contourSeries.summarize!([s] as never, f)).toMatch(/3 levels from 1 to 3/);
  });
});
