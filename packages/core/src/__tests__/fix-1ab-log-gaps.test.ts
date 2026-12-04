import { describe, expect, it } from 'vitest';
import { createScale } from '../scales/scales';
import { areaSeries, lineSeries } from '../series/line';
import { scatterSeries } from '../series/scatter';
import { renderToSVGString } from '../svg/ssr';
import { polyline, symbolPath, trianglesPath } from '../svg/svg';

const logY = (domain: number[]) => createScale({ type: 'log', domain, range: [300, 0] });

describe('log scale domains', () => {
  it('all-zero data falls back to a finite [1, 10] domain', () => {
    const s = logY([0, 0]);
    const [a, b] = s.domain().map(Number);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(Number.isFinite(s.map(1))).toBe(true);
    expect(Number.isFinite(s.map(10))).toBe(true);
  });

  it('all-negative data never gives a reversed domain', () => {
    const s = logY([-5, -1]);
    const [a, b] = s.domain().map(Number);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(Number.isFinite(s.map(a))).toBe(true);
  });

  it('ignores zeros and negatives in mixed data', () => {
    const [a, b] = logY([0, -3, 10, 1000]).domain().map(Number);
    expect(a).toBe(10);
    expect(b).toBe(1000);
  });
});

/** Subpaths of every `d` attribute on path elements with no fill (lines). */
const linePaths = (svg: string) => [...svg.matchAll(/<path d="([^"]+)" fill="none"[^>]*stroke-width="2"/g)].map((m) => m[1]);

describe('non-finite mapped values are gaps', () => {
  it('a zero on a log y axis breaks the line instead of spiking to the edge', () => {
    const svg = renderToSVGString(
      { xAxis: [{ scaleType: 'point', data: ['a', 'b', 'c', 'd'] }], yAxis: [{ scaleType: 'log' }], series: [{ type: 'line', data: [10, 0, 100, 1000] } as never] },
      { series: [lineSeries], width: 400, height: 300 },
    );
    const paths = linePaths(svg);
    expect(paths.length).toBe(1);
    // Only the run b..d is drawn: one subpath, three points, no NaN / Infinity, nothing at the top edge (y 0).
    const d = paths[0];
    expect(d).not.toMatch(/NaN|Infinity/);
    expect((d.match(/M/g) ?? []).length).toBe(1);
    expect((d.match(/L/g) ?? []).length).toBe(1);
    for (const [, y] of d.matchAll(/[ML][\d.-]+,([\d.-]+)/g)) expect(Number(y)).toBeGreaterThan(1);
  });

  it('a zero on a log y axis also breaks the area', () => {
    const svg = renderToSVGString(
      { xAxis: [{ scaleType: 'point', data: ['a', 'b', 'c', 'd', 'e'] }], yAxis: [{ scaleType: 'log' }], series: [{ type: 'area', data: [10, 20, 0, 100, 1000] } as never] },
      { series: [areaSeries], width: 400, height: 300 },
    );
    expect(svg).not.toMatch(/NaN|Infinity/);
    const areas = [...svg.matchAll(/<path d="([^"]+Z)"/g)].map((m) => m[1]);
    expect(areas.length).toBe(2);
  });

  it('scatter positions that map to non-finite pixels are skipped', () => {
    const svg = renderToSVGString(
      { xAxis: [{}], yAxis: [{ scaleType: 'log', min: 1, max: 100 }], series: [{ type: 'scatter', positions: new Float32Array([1, 10, 2, 0, 3, 50]) } as never] },
      { series: [scatterSeries], width: 400, height: 300 },
    );
    expect(svg).not.toMatch(/NaN|Infinity/);
    expect((svg.match(/<circle/g) ?? []).length).toBe(2);
  });

  it('svg path helpers skip non-finite coordinates instead of drawing them at 0', () => {
    expect(polyline([{ x: 1, y: 1 }, { x: 2, y: Infinity }, { x: 3, y: 3 }, { x: 4, y: 4 }])).toBe('M1,1M3,3L4,4');
    expect(symbolPath(0, Number.NaN, 5, 4)).toBe('');
    expect(trianglesPath([0, 0, 1, 0, 0, 1, 0, 0, Infinity, 0, 0, 1])).toBe('M0,0L1,0L0,1Z');
  });
});
