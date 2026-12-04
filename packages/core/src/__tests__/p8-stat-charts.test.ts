import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getFormatter } from '../format/format';
import { calendarCell, calendarDay, calendarSeries, daysInYear, weeksInYear } from '../series/calendar';
import { contourSeries } from '../series/contour';
import { hexbinSeries } from '../series/hexbin';
import { marimekkoLayout, marimekkoSeries } from '../series/marimekko';
import { parallelScales, parallelSeries } from '../series/parallel';
import { dumbbellSeries, lollipopSeries, ridgelineSeries, slopeSeries, spreadLabels } from '../series/presets';
import type { NormalizeContext, SeriesDefinition } from '../series/types';
import { densityStats, kernelDensity, scott, silverman, violinSeries } from '../series/violin';
import { renderToSVGString } from '../svg/ssr';

const f = getFormatter('en-US');

const nctx = (hidden: string[] = []): NormalizeContext => {
  let c = 0;
  let i = 0;
  return {
    axisData: () => undefined,
    nextColor: () => ['#3b6fe0', '#e8743b', '#19a979', '#945ecf'][c++ % 4],
    scheme: 'light',
    nextIndex: () => i++,
    isHidden: (id) => hidden.includes(id),
  };
};

/** Deterministic normal-ish samples. */
function sample(n: number, mean: number, sd: number, seed = 1): number[] {
  let s = seed >>> 0;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  return Array.from({ length: n }, () => mean + sd * Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()));
}

describe('kernel density', () => {
  it('integrates to 1', () => {
    const v = [1, 2, 2.5, 3, 7].sort((a, b) => a - b);
    const at = Array.from({ length: 2001 }, (_, i) => -10 + i * 0.01);
    const d = kernelDensity(v, 0.8, at);
    let area = 0;
    for (let i = 0; i < d.length; i++) area += d[i] * 0.01;
    expect(area).toBeCloseTo(1, 3);
    const e = kernelDensity(v, 0.8, at, 'epanechnikov');
    area = 0;
    for (let i = 0; i < e.length; i++) area += e[i] * 0.01;
    expect(area).toBeCloseTo(1, 3);
  });

  it('matches a single Gaussian kernel exactly', () => {
    const d = kernelDensity([0], 2, [0, 2]);
    expect(d[0]).toBeCloseTo(1 / (2 * Math.sqrt(2 * Math.PI)), 12);
    expect(d[1]).toBeCloseTo(Math.exp(-0.5) / (2 * Math.sqrt(2 * Math.PI)), 12);
  });

  it('uses Silverman and Scott rules of thumb', () => {
    const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const sd = Math.sqrt(v.reduce((a, x) => a + (x - 5.5) ** 2, 0) / 9);
    // IQR (7.75 - 3.25 = 4.5) / 1.34 = 3.36 is above sd (3.03): Silverman takes the smaller.
    expect(silverman(v)).toBeCloseTo(0.9 * sd * 10 ** -0.2, 10);
    expect(scott(v)).toBeCloseTo(1.06 * sd * 10 ** -0.2, 10);
    // Constant samples still get a positive bandwidth (no NaN).
    expect(silverman([4, 4, 4])).toBeGreaterThan(0);
  });

  it('summarizes a sample: quartiles, whiskers and a curve around the data', () => {
    const st = densityStats([1, 2, 3, 4, 5, 6, 7, 8, 100], { samples: 50, cut: 0 });
    expect(st.median).toBe(5);
    expect(st.q1).toBe(3);
    expect(st.q3).toBe(7);
    expect(st.upperWhisker).toBe(8);
    expect(st.at[0]).toBe(1);
    expect(st.at[49]).toBe(100);
    expect(st.peak).toBeGreaterThan(0);
  });
});

describe('violin series', () => {
  const rows = [...sample(80, 10, 2).map((v) => ({ category: 'A', value: v })), ...sample(60, 14, 3, 9).map((v) => ({ category: 'B', value: v }))];

  it('groups values per category and spans the curves on the value axis', () => {
    const series = violinSeries.normalize({ type: 'violin', data: rows } as never, nctx());
    expect(series).toHaveLength(1);
    expect(series[0].points.map((p) => p.x)).toEqual(['A', 'B']);
    const req = violinSeries.requirements!(series);
    expect(req.x.requiresBand).toBe(true);
    expect(Math.min(...(req.y.values as number[]))).toBeLessThan(Math.min(...rows.map((r) => r.value)));
    expect(violinSeries.formatValue!(series[0], series[0].points[0], f)).toMatch(/^n 80 · median /);
    expect(violinSeries.describeItem!(series[0], series[0].points[1], f)).toMatch(/^B: 60 values, median /);
    expect(violinSeries.summarize!(series, f)).toMatch(/^Violin plot\. 2 distributions/);
  });

  it('swaps axes when horizontal and dodges groups', () => {
    const grouped = rows.map((r, i) => ({ ...r, g: i % 2 ? 'x' : 'y' }));
    const series = violinSeries.normalize({ type: 'violin', data: grouped, groupBy: 'g', layout: 'horizontal' } as never, nctx());
    expect(series).toHaveLength(2);
    const req = violinSeries.requirements!(series);
    expect(req.y.requiresBand).toBe(true);
  });
});

describe('calendar placement', () => {
  const tz = process.env.TZ;
  beforeAll(() => {
    // A zone with daylight saving time, so local-day logic is exercised across the changes.
    process.env.TZ = 'America/New_York';
  });
  afterAll(() => {
    process.env.TZ = tz;
  });

  it('places days in week columns and weekday rows', () => {
    // Jan 1 2025 is a Wednesday.
    expect(calendarCell({ y: 2025, m: 0, d: 1 }, 0)).toEqual({ dayOfYear: 0, weekday: 3, row: 3, col: 0 });
    expect(calendarCell({ y: 2025, m: 0, d: 5 }, 0)).toMatchObject({ row: 0, col: 1 });
    // Monday-first weeks: Sunday Jan 5 is the last row of the first column.
    expect(calendarCell({ y: 2025, m: 0, d: 5 }, 1)).toMatchObject({ row: 6, col: 0 });
    expect(calendarCell({ y: 2025, m: 0, d: 6 }, 1)).toMatchObject({ row: 0, col: 1 });
  });

  it('handles leap years', () => {
    expect(daysInYear(2024)).toBe(366);
    expect(daysInYear(2025)).toBe(365);
    expect(daysInYear(1900)).toBe(365);
    expect(daysInYear(2000)).toBe(366);
    expect(calendarCell({ y: 2024, m: 1, d: 29 }, 0).dayOfYear).toBe(59);
    expect(calendarCell({ y: 2024, m: 11, d: 31 }, 0).dayOfYear).toBe(365);
    // A leap year starting on Saturday spills into a 54th Sunday-first week.
    expect(weeksInYear(2000, 0)).toBe(54);
    expect(weeksInYear(2025, 0)).toBe(53);
  });

  it('steps one day at a time across daylight saving changes (local time)', () => {
    for (const [y, m] of [
      [2025, 2],
      [2025, 10],
    ]) {
      let prev = -1;
      for (let d = 1; d <= 30; d++) {
        // Noon local time and the last minute of the day both name the same calendar day.
        const day = calendarDay(new Date(y, m, d, 23, 59), false)!;
        expect(day).toEqual({ y, m, d });
        const c = calendarCell(day, 0);
        if (prev >= 0) expect(c.dayOfYear).toBe(prev + 1);
        prev = c.dayOfYear;
      }
    }
  });

  it('reads date-only strings as written, other values in local time or UTC', () => {
    expect(calendarDay('2025-03-09')).toEqual({ y: 2025, m: 2, d: 9 });
    expect(calendarDay('2025-03-09', true)).toEqual({ y: 2025, m: 2, d: 9 });
    // 02:00 UTC on Jan 1 is still Dec 31 in New York.
    const t = Date.UTC(2025, 0, 1, 2);
    expect(calendarDay(t, true)).toEqual({ y: 2025, m: 0, d: 1 });
    expect(calendarDay(t, false)).toEqual({ y: 2024, m: 11, d: 31 });
    expect(calendarDay('not a date')).toBeNull();
  });

  it('combines rows per day and stacks the years with data', () => {
    const rows = [
      { date: '2024-12-31', value: 2 },
      { date: '2024-12-31', value: 3 },
      { date: new Date(2025, 0, 2), value: 7 },
    ];
    const [s] = calendarSeries.normalize({ type: 'calendar', data: rows } as never, nctx());
    expect(s.points.map((p) => [p.key, p.y])).toEqual([
      ['2024-12-31', 5],
      ['2025-01-02', 7],
    ]);
    expect((s as unknown as { calYears: number[] }).calYears).toEqual([2024, 2025]);
    const [m] = calendarSeries.normalize({ type: 'calendar', data: rows, aggregate: 'max' } as never, nctx());
    expect(m.points[0].y).toBe(3);
    expect(calendarSeries.formatValue!(s, s.points[0], f)).toBe('Tue, Dec 31, 2024: 5');
    expect(calendarSeries.describeItem!(s, s.points[1], f)).toBe('Thursday, January 2, 2025: 7');
  });
});

describe('parallel coordinates scales', () => {
  const rows = [
    { name: 'a', mpg: 18, cyl: 8, origin: 'US' },
    { name: 'b', mpg: 31, cyl: 4, origin: 'Japan' },
    { name: 'c', mpg: 24, cyl: 6, origin: 'Europe' },
    { name: 'd', mpg: null, cyl: 4, origin: 'Japan' },
  ];

  it('builds nice linear scales and point scales for text', () => {
    const [mpg, cyl, origin] = parallelScales(rows, ['mpg', { field: 'cyl', reverse: true }, 'origin']);
    expect(mpg.type).toBe('linear');
    expect(mpg.domain).toEqual([18, 32]);
    expect(mpg.position(25)).toBeCloseTo(0.5);
    expect(mpg.position(null)).toBeNull();
    // Reversed: the largest value at the bottom.
    expect(cyl.position(8)).toBeLessThan(cyl.position(4)!);
    expect(origin.type).toBe('point');
    expect(origin.domain).toEqual(['US', 'Japan', 'Europe']);
    expect(origin.position('US')).toBeCloseTo(1 / 6);
    expect(origin.position('Mars')).toBeNull();
    expect(origin.ticks.map((t) => t.value)).toEqual(['US', 'Japan', 'Europe']);
  });

  it('honors fixed ends and explicit category order', () => {
    const [mpg, origin] = parallelScales(rows, [{ field: 'mpg', min: 0, max: 40 }, { field: 'origin', categories: ['Europe', 'Japan', 'US'] }]);
    expect(mpg.domain).toEqual([0, 40]);
    expect(origin.position('Europe')).toBeCloseTo(1 / 6);
  });

  it('splits rows by a text color field into series and shares the axes', () => {
    const series = parallelSeries.normalize({ type: 'parallel', data: rows, dimensions: ['mpg', 'cyl'], colorBy: 'origin', labelField: 'name' } as never, nctx());
    expect(series.map((s) => s.label)).toEqual(['US', 'Japan', 'Europe']);
    expect(series[1].points.map((p) => p.label)).toEqual(['b', 'd']);
    expect(parallelSeries.formatValue!(series[0], series[0].points[0], f)).toBe('a: mpg 18 · cyl 8');
    expect(parallelSeries.describeItem!(series[1], series[1].points[1], f)).toBe('d: mpg –, cyl 4');
    expect(parallelSeries.summarize!(series, f)).toMatch(/^Parallel coordinates: 4 rows in 3 groups/);
    const numeric = parallelSeries.normalize({ type: 'parallel', data: rows, dimensions: ['cyl', 'origin'], colorBy: 'mpg' } as never, nctx());
    expect(numeric).toHaveLength(1);
    expect(parallelSeries.legendEntries!(numeric, f)[0].shape).toBe('gradient');
  });
});

describe('marimekko', () => {
  const rows = [
    { category: 'North', segment: 'A', value: 30 },
    { category: 'North', segment: 'B', value: 10 },
    { category: 'South', segment: 'A', value: 15 },
    { category: 'South', segment: 'B', value: 45 },
  ];

  it('sizes columns by total and segments by share of their column', () => {
    const series = marimekkoSeries.normalize({ type: 'marimekko', data: rows } as never, nctx());
    expect(series.map((s) => s.label)).toEqual(['A', 'B']);
    const shared = (series[0] as unknown as { mekko: Parameters<typeof marimekkoLayout>[0] }).mekko;
    const l = marimekkoLayout(shared);
    expect(l.get('A|North')).toEqual({ x0: 0, x1: 0.4, y0: 0, y1: 0.75 });
    expect(l.get('B|South')!.x0).toBeCloseTo(0.4);
    expect(l.get('B|South')!.y1).toBeCloseTo(1);
    expect(marimekkoSeries.formatValue!(series[1], series[1].points[1], f)).toBe('South: 45 · 75% of South · 45% of the total');
    // Hiding a segment re-normalizes the columns.
    series[1].hidden = true;
    expect(marimekkoLayout(shared).get('A|South')).toEqual({ x0: 30 / 45, x1: 1, y0: 0, y1: 1 });
  });
});

describe('presets', () => {
  it('spreads end labels apart within bounds', () => {
    expect(spreadLabels([10, 11, 50], 5)).toEqual([10, 15, 50]);
    expect(spreadLabels([98, 99, 100], 5, 0, 100)).toEqual([90, 95, 100]);
  });

  it('dumbbells pair two values and hide either end from the legend', () => {
    const data = [
      { category: 'A', start: 10, end: 14 },
      { category: 'B', start: 20, end: 12 },
    ];
    const [s] = dumbbellSeries.normalize({ type: 'dumbbell', data, startLabel: '2015', endLabel: '2025', sort: 'descending' } as never, nctx());
    expect(s.points.map((p) => p.x)).toEqual(['A', 'B']);
    expect(dumbbellSeries.legendEntries!([s], f).map((e) => e.label)).toEqual(['2015', '2025']);
    expect(dumbbellSeries.formatValue!(s, s.points[1], f)).toBe('B: 2015 20 → 2025 12 (−8)');
    const req = dumbbellSeries.requirements!([s]);
    expect(req.y.requiresBand).toBe(true);
    // Both values of every row, plus 8% of the range on each side for the value labels.
    expect(req.x.values).toEqual([10, 14, 20, 12, 9.2, 20.8]);
  });

  it('slope rows keep both values and color by direction', () => {
    const [s] = slopeSeries.normalize({ type: 'slope', data: [{ label: 'X', start: 4, end: 9 }, { label: 'Y', start: 8, end: 3 }], colorBy: 'direction' } as never, nctx());
    expect(s.points[0].color).not.toEqual(s.points[1].color);
    expect(slopeSeries.formatValue!(s, s.points[0], f)).toBe('4 → 9 (+5, +125%)');
    expect(slopeSeries.requirements!([s]).x.values).toEqual(['Before', 'After']);
  });

  it('ridgelines put categories on a band y axis with one color each', () => {
    const rows = [...sample(50, 3, 1).map((v) => ({ category: 'Mon', value: v })), ...sample(50, 5, 1, 3).map((v) => ({ category: 'Tue', value: v }))];
    const [s] = ridgelineSeries.normalize({ type: 'ridgeline', data: rows } as never, nctx());
    expect(ridgelineSeries.requirements!([s]).y.requiresBand).toBe(true);
    expect(s.points[0].color).not.toEqual(s.points[1].color);
    expect(ridgelineSeries.legendEntries!([s], f)).toHaveLength(2);
    expect(ridgelineSeries.formatValue!(s, s.points[0], f)).toMatch(/^Mon: n 50 · median /);
  });
});

describe('server rendering of every stat chart', () => {
  const pts = sample(300, 50, 12).map((x, i) => ({ x, y: x * 0.6 + sample(1, 0, 6, i + 3)[0], g: i % 3 ? 'a' : 'b' }));
  const dist = [...sample(60, 10, 2).map((v) => ({ category: 'A', value: v })), ...sample(60, 13, 3, 5).map((v) => ({ category: 'B', value: v }))];
  const days = Array.from({ length: 500 }, (_, i) => ({ date: new Date(2024, 0, 1 + i), value: (i * 37) % 11 }));
  const cars = Array.from({ length: 40 }, (_, i) => ({ mpg: 15 + (i % 17), hp: 60 + ((i * 13) % 150), weight: 1800 + ((i * 71) % 2000), origin: ['US', 'EU', 'JP'][i % 3] }));
  const cases: [string, SeriesDefinition<never>, Record<string, unknown>][] = [
    ['violin', violinSeries as never, { data: dist }],
    ['violin horizontal quartiles', violinSeries as never, { data: dist, layout: 'horizontal', inner: 'quartiles', side: 'end' }],
    ['hexbin', hexbinSeries as never, { data: pts, bins: 14 }],
    ['contour', contourSeries as never, { data: pts, thresholds: 8 }],
    ['contour lines only', contourSeries as never, { data: pts, fill: false }],
    ['calendar', calendarSeries as never, { data: days, weekStart: 1 }],
    ['parallel', parallelSeries as never, { data: cars, colorBy: 'origin', curve: 'smooth' }],
    ['parallel numeric color', parallelSeries as never, { data: cars, colorBy: 'mpg' }],
    ['marimekko', marimekkoSeries as never, { data: [{ category: 'N', segment: 'a', value: 3 }, { category: 'N', segment: 'b', value: 5 }, { category: 'S', segment: 'a', value: 7 }, { category: 'S', segment: 'b', value: 1 }] }],
    ['lollipop', lollipopSeries as never, { data: [{ category: 'A', value: 4 }, { category: 'B', value: -2 }, { category: 'C', value: 7 }], showValues: true }],
    ['dumbbell', dumbbellSeries as never, { data: [{ category: 'A', start: 4, end: 9 }, { category: 'B', start: 6, end: 2 }], showValues: true }],
    ['slope', slopeSeries as never, { data: [{ label: 'A', start: 4, end: 9 }, { label: 'B', start: 6, end: 2 }, { label: 'C', start: 6.2, end: 2.1 }] }],
    ['ridgeline', ridgelineSeries as never, { data: dist, showMedian: true }],
  ];
  for (const [name, def, opts] of cases)
    it(`${name} renders marks and no NaN`, () => {
      const type = (def as unknown as { type: string }).type;
      const svg = renderToSVGString({ series: [{ type, ...opts } as never], legend: true, animation: false, title: name }, { series: [def], width: 560, height: 360 });
      expect(svg).not.toMatch(/NaN|undefined|Infinity/);
      expect((svg.match(/<(path|rect|circle) /g) ?? []).length).toBeGreaterThan(4);
    });

  it('parallel and marimekko draw their own axes and labels', () => {
    const svg = renderToSVGString({ series: [{ type: 'parallel', data: cars, dimensions: ['mpg', 'hp', 'weight', 'origin'] } as never], animation: false }, { series: [parallelSeries], width: 560, height: 360 });
    for (const t of ['mpg', 'hp', 'weight', 'origin', 'US', 'EU']) expect(svg).toContain(`>${t}<`);
    const mk = renderToSVGString(
      { series: [{ type: 'marimekko', data: [{ category: 'North', segment: 'a', value: 30 }, { category: 'South', segment: 'a', value: 10 }] } as never], animation: false },
      { series: [marimekkoSeries], width: 560, height: 360 },
    );
    expect(mk).toContain('>North<');
    expect(mk).toContain('>75%<');
    expect(mk).toContain('>100%<');
  });

  it('calendar labels months and weekdays', () => {
    const svg = renderToSVGString({ series: [{ type: 'calendar', data: days } as never], animation: false }, { series: [calendarSeries], width: 760, height: 300 });
    for (const t of ['2024', '2025', 'Mar', 'Mon']) expect(svg).toContain(`>${t}<`);
    // One cell per day of both years.
    expect((svg.match(/<(path|rect) /g) ?? []).length).toBeGreaterThanOrEqual(366 + 365);
  });
});
