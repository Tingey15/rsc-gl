import { describe, expect, it } from 'vitest';
import { scaleViewTransform, rezoomAxis, layoutCartesian, axisBreakSpans } from '../components/axes';
import { getFormatter } from '../format/format';
import { activeBreaks, createScale } from '../scales/scales';
import { barSeries } from '../series/bar';
import { lineSeries } from '../series/line';
import { affineOf, scatterSeries } from '../series/scatter';
import { normalizeGroups, toResolvedSeries } from '../series/normalize';
import type { NormalizeContext, SeriesDefinition } from '../series/types';
import { renderToSVGString } from '../svg/ssr';
import { getTheme } from '../theme/theme';
import type { BarSeriesOptions, ChartOptions } from '../types';

const f = getFormatter('en-US');
const theme = getTheme('light');

describe('broken scales', () => {
  // 0..1000 on 0..412 px with 100..900 skipped in a 12 px gap: 200 kept units on 400 px (2 px per unit).
  const s = createScale({ type: 'linear', domain: [0, 1000], range: [0, 412], domainLimit: 'strict', breaks: [{ from: 100, to: 900 }] });

  it('maps piecewise: kept ranges share the axis, the break takes its gap', () => {
    expect(s.breaks).toEqual([{ from: 100, to: 900, gap: 12 }]);
    expect(s.map(0)).toBe(0);
    expect(s.map(50)).toBe(100);
    expect(s.map(100)).toBe(200);
    // Values inside the break are squeezed into the gap.
    expect(s.map(500)).toBe(206);
    expect(s.map(900)).toBe(212);
    expect(s.map(1000)).toBe(412);
    // Outside the domain the end pieces extend.
    expect(s.map(-50)).toBe(-100);
    expect(s.map(1050)).toBe(512);
  });

  it('inverts every piece', () => {
    for (const v of [0, 37, 100, 300, 900, 950, 1000, -20, 1100]) expect(s.invert(s.map(v)) as number).toBeCloseTo(v, 9);
  });

  it('works on reversed (y) ranges', () => {
    const y = createScale({ type: 'linear', domain: [0, 1000], range: [412, 0], domainLimit: 'strict', breaks: [{ from: 100, to: 900, gap: 12 }] });
    expect(y.map(0)).toBe(412);
    expect(y.map(100)).toBe(212);
    expect(y.map(900)).toBe(200);
    expect(y.map(1000)).toBe(0);
    expect(y.invert(206) as number).toBeCloseTo(500, 9);
  });

  it('ticks never fall inside a break', () => {
    const ticks = s.ticks(10).map(Number);
    expect(ticks.length).toBeGreaterThan(3);
    expect(ticks.some((t) => t > 100 && t < 900)).toBe(false);
    expect(ticks).toContain(0);
    expect(ticks).toContain(1000);
    expect([...ticks].sort((a, b) => a - b)).toEqual(ticks);
  });

  it('merges overlapping breaks, clips them to the domain and ignores one covering everything', () => {
    expect(activeBreaks([{ from: 50, to: 120 }, { from: 100, to: 200, gap: 20 }, { from: -10, to: 5 }], 0, 1000)).toEqual([
      { from: 0, to: 5, gap: 12 },
      { from: 50, to: 200, gap: 20 },
    ]);
    expect(activeBreaks([{ from: 900, to: 300 }], 0, 1000)).toEqual([{ from: 300, to: 900, gap: 12 }]);
    expect(activeBreaks([{ from: -1, to: 2000 }], 0, 1000)).toEqual([]);
    expect(activeBreaks([{ from: 2000, to: 3000 }], 0, 1000)).toEqual([]);
  });

  it('time scales break too (dates)', () => {
    const d0 = Date.UTC(2024, 0, 1);
    const day = 864e5;
    const t = createScale({ type: 'utc', domain: [d0, d0 + 30 * day], range: [0, 300], domainLimit: 'strict', breaks: [{ from: new Date(d0 + 10 * day), to: new Date(d0 + 20 * day), gap: 10 }] });
    expect(t.map(d0 + 10 * day)).toBeCloseTo(145, 9);
    expect(t.map(d0 + 20 * day)).toBeCloseTo(155, 9);
    expect(t.ticks(6).map(Number).some((v) => v > d0 + 10 * day && v < d0 + 20 * day)).toBe(false);
  });

  it('are not affine: the scatter fast path and the zoom preview transform step aside', () => {
    expect(affineOf(s)).toBeNull();
    const plain = createScale({ type: 'linear', domain: [0, 1000], range: [0, 412], domainLimit: 'strict' });
    expect(affineOf(plain)).not.toBeNull();
    expect(scaleViewTransform(plain, s)).toBeNull();
    expect(scaleViewTransform(s, plain)).toBeNull();
  });
});

const nctx = (): NormalizeContext => {
  let i = 0;
  return { axisData: () => undefined, nextColor: () => '#3b6fe0', scheme: 'light', nextIndex: () => i++, isHidden: () => false };
};

describe('broken axes in charts', () => {
  const data = [
    { cat: 'A', value: 40 },
    { cat: 'B', value: 55 },
    { cat: 'C', value: 980 },
    { cat: 'D', value: 62 },
  ];
  const bar: BarSeriesOptions = { type: 'bar', data, dimension: 'cat', metric: 'value' };

  const layout = (o: Partial<ChartOptions>) => {
    const series = barSeries.normalize(bar, nctx());
    barSeries.process!(series);
    return layoutCartesian({
      defs: new Map([['bar', barSeries as SeriesDefinition]]),
      series,
      yAxis: o.yAxis,
      width: 600,
      height: 400,
      formatter: f,
      theme,
      measure: (t) => t.length * 6,
    });
  };

  it('pass breaks to the value axis and space ticks around the gap', () => {
    const l = layout({ yAxis: [{ breaks: [{ from: 100, to: 900 }] }] });
    const y = l.yAxes[0];
    expect(y.scale.breaks?.length).toBe(1);
    const values = y.ticks.map((t) => Number(t.value));
    expect(values.some((v) => v > 100 && v < 900)).toBe(false);
    // Labels never overlap: neighbouring ticks are at least a line apart.
    const pos = y.ticks.map((t) => t.pos).sort((a, b) => a - b);
    for (let i = 1; i < pos.length; i++) expect(pos[i] - pos[i - 1]).toBeGreaterThanOrEqual(theme.fontSize * 1.25 - 1e-9);
    const [[g0, g1]] = axisBreakSpans(y);
    expect(g1 - g0).toBeCloseTo(12, 9);
  });

  it('keep their breaks when zoomed (data units) and drop the ones left outside', () => {
    const l = layout({ yAxis: [{ breaks: [{ from: 100, to: 900 }] }] });
    const env = { formatter: f, theme, measure: (t: string) => t.length * 6 };
    const inside = rezoomAxis(l.yAxes[0], [50, 950], null, env)!;
    expect(inside.scale.breaks).toEqual([{ from: 100, to: 900, gap: 12 }]);
    const below = rezoomAxis(l.yAxes[0], [0, 90], null, env)!;
    expect(below.scale.breaks).toBeUndefined();
    // Inside the break only: nothing would be left, so the window shows unbroken.
    const within = rezoomAxis(l.yAxes[0], [200, 800], null, env)!;
    expect(within.scale.breaks).toBeUndefined();
  });

  it('render a zigzag break marker and skipped ticks to SVG', () => {
    const plain = renderToSVGString({ animation: false, series: [bar] }, { series: [barSeries], width: 600, height: 400 });
    const broken = renderToSVGString({ animation: false, series: [bar], yAxis: [{ breaks: [{ from: 100, to: 900 }] }] }, { series: [barSeries], width: 600, height: 400 });
    expect(broken).not.toMatch(/NaN|undefined|Infinity/);
    // Zigzags: stroked polylines of five points (M + four L) straddling the axis, one per gap edge.
    const zigzag = /d="M-?[\d.]+,-?[\d.]+(L-?[\d.]+,-?[\d.]+){4}" fill="none"/g;
    expect((broken.match(zigzag) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(plain.match(zigzag) ?? []).toHaveLength(0);
    expect(plain).toContain('>400<');
    for (const t of ['200', '400', '600', '800']) expect(broken).not.toContain(`>${t}<`);
  });

  it('x axes break too (line and scatter)', () => {
    const rows = [1, 2, 3, 50, 51, 52].map((x) => ({ x, y: x % 7 }));
    for (const def of [lineSeries, scatterSeries]) {
      const svg = renderToSVGString(
        { animation: false, series: [{ type: def.type, data: rows, dimension: 'x', metric: 'y' } as never], xAxis: [{ scaleType: 'linear', breaks: [{ from: 5, to: 48, gap: 16 }] }] },
        { series: [def], width: 600, height: 300 },
      );
      expect(svg).not.toMatch(/NaN|undefined|Infinity/);
      expect(svg).not.toContain('>20<');
    }
    // Normalization is unaffected: the series keep their raw x values.
    const g = normalizeGroups({ type: 'line', data: rows, dimension: 'x', metric: 'y' }, nctx(), { dimension: 'x', metric: 'y' }, 'l');
    expect(toResolvedSeries({ type: 'line' }, g, nctx(), 'line')[0].points.map((p) => p.x)).toEqual([1, 2, 3, 50, 51, 52]);
  });
});
