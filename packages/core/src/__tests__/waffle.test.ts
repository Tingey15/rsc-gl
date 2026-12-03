import { describe, expect, it } from 'vitest';
import { getFormatter } from '../format/format';
import { renderToSVGString } from '../svg/ssr';
import { waffleAllocation, waffleArcRows, waffleCounts, waffleSeries, type WaffleSeriesOptions } from '../series/waffle';
import type { NormalizeContext, ResolvedSeries } from '../series/types';

const f = getFormatter('en-US');

function resolve(options: WaffleSeriesOptions, hidden: string[] = []): ResolvedSeries<WaffleSeriesOptions> {
  let color = 0;
  let index = 0;
  const ctx: NormalizeContext = {
    axisData: () => undefined,
    nextColor: () => ['#3b6fe0', '#e8743b', '#19a979', '#945ecf'][color++ % 4],
    scheme: 'light',
    nextIndex: () => index++,
    isHidden: (id) => hidden.includes(id),
  };
  return waffleSeries.normalize(options, ctx)[0];
}

const data = [
  { label: 'Search', value: 38 },
  { label: 'Social', value: 24 },
  { label: 'Direct', value: 18 },
  { label: 'Email', value: 12 },
  { label: 'Referral', value: 8 },
];

describe('waffle cell allocation', () => {
  it('largest remainder keeps the cell total equal to the rounded total', () => {
    // 3 equal thirds of 100 cells: plain rounding would give 99.
    expect(waffleCounts([1, 1, 1], 0.03)).toEqual([34, 33, 33]);
    expect(waffleCounts([1, 1, 1], 0.03, 'round')).toEqual([33, 33, 33]);
    expect(waffleCounts([1, 1, 1], 0.03, 'floor')).toEqual([33, 33, 33]);
    expect(waffleCounts([1, 1, 1], 0.03, 'ceil')).toEqual([34, 34, 34]);
  });

  it('keeps every layout within the cell budget', () => {
    const point = (y: number, i: number) => ({ key: `k${i}`, index: i, x: `k${i}`, y, label: `k${i}` }) as never;
    // A long fixed side: the grown side must not push the grid past 20,000 cells.
    const wide = waffleAllocation({ type: 'waffle', unit: 1, columns: 7000 }, [point(1e7, 0)]);
    expect(wide.rows * wide.columns).toBeLessThanOrEqual(20000);
    // Multiples share the budget between their panels.
    const twelve = Array.from({ length: 12 }, (_, i) => point(10, i));
    const multi = waffleAllocation({ type: 'waffle', layout: 'multiples', rows: 100, columns: 200 }, twelve);
    expect(multi.cells * 12).toBeLessThanOrEqual(20000);
    // Partial cells stop at the end of the cells too.
    const partial = waffleAllocation({ type: 'waffle', layout: 'bars', unit: 1, partialCells: true }, [point(15000, 0), point(15000, 1)]);
    expect(partial.exact.reduce((a, e) => a + e, 0)).toBeLessThanOrEqual(20000);
    // An infinite total is no total.
    expect(waffleAllocation({ type: 'waffle', total: Infinity }, [point(40, 0), point(60, 1)]).total).toBe(100);
  });

  it('trims counts from the end to fit the grid', () => {
    expect(waffleCounts([80, 40], 1, 'largest-remainder', 100)).toEqual([80, 20]);
  });

  it('defaults to a 10 × 10 grid of the visible total', () => {
    const s = resolve({ type: 'waffle', data });
    const al = waffleAllocation(s.options, s.points);
    expect(al.cells).toBe(100);
    expect(al.unit).toBe(1);
    expect(al.counts).toEqual([38, 24, 18, 12, 8]);
  });

  it('hidden categories hand their cells back', () => {
    const s = resolve({ type: 'waffle', data }, ['Search']);
    const al = waffleAllocation(s.options, s.points);
    expect(al.points.map((p) => p.label)).toEqual(['Social', 'Direct', 'Email', 'Referral']);
    expect(al.counts.reduce((a, c) => a + c, 0)).toBe(100);
  });

  it('a goal leaves the rest of the grid empty', () => {
    const s = resolve({ type: 'waffle', data: [{ label: 'Done', value: 212 }], total: 500 });
    const al = waffleAllocation(s.options, s.points);
    expect(al.unit).toBe(5);
    expect(al.counts).toEqual([42]);
  });

  it('unit charts grow the grid to fit', () => {
    const s = resolve({ type: 'waffle', data: [{ label: 'Bus', value: 41200 }, { label: 'Rail', value: 28600 }], unit: 1000, columns: 12 });
    const al = waffleAllocation(s.options, s.points);
    expect(al.columns).toBe(12);
    expect(al.rows).toBe(6);
    expect(al.counts).toEqual([41, 29]);
  });

  it('an arc with a unit gets exactly the cells it needs', () => {
    const s = resolve({ type: 'waffle', data: [{ label: 'A', value: 230 }, { label: 'B', value: 151 }, { label: 'C', value: 69 }], layout: 'arc', unit: 1 });
    const al = waffleAllocation(s.options, s.points);
    expect(al.cells).toBe(450);
    expect(al.counts).toEqual([230, 151, 69]);
  });

  it('arc rows grow with the cell count, and can be fixed', () => {
    const o = { type: 'waffle', layout: 'arc' } as const;
    expect(waffleArcRows(100, o)).toBeLessThan(waffleArcRows(450, o));
    expect(waffleArcRows(450, { ...o, arcRows: 6 })).toBe(6);
    // A wider hole leaves room for fewer rows.
    expect(waffleArcRows(450, { ...o, innerRadius: 0.8 })).toBeLessThan(waffleArcRows(450, o));
  });

  it('shares of a unit chart are of the values, not the grid', () => {
    const s = resolve({ type: 'waffle', data: [{ label: 'Bus', value: 41200 }, { label: 'Rail', value: 28600 }], unit: 1000, columns: 12 });
    expect(waffleAllocation(s.options, s.points).total).toBe(69800);
    expect(waffleSeries.describeItem!(s, s.points[0], f)).toMatch(/^Bus: 41,200, 59% of 69,800/);
  });

  it('caps oversized and non-finite grids', () => {
    const big = resolve({ type: 'waffle', data, rows: Infinity, columns: 1e9 });
    const al = waffleAllocation(big.options, big.points);
    expect(al.rows).toBe(10);
    expect(al.cells).toBeLessThanOrEqual(20000);
    const wide = resolve({ type: 'waffle', data, unit: 1, columns: 100000 });
    expect(waffleAllocation(wide.options, wide.points).cells).toBeLessThanOrEqual(20000);
  });

  it('adds up rows that share a label', () => {
    const s = resolve({ type: 'waffle', data: [{ label: 'A', value: 10 }, { label: 'B', value: 5 }, { label: 'A', value: 5 }] });
    expect(s.points.map((p) => [p.label, p.y, p.index])).toEqual([
      ['A', 15, 0],
      ['B', 5, 1],
    ]);
  });

  it('sorts categories', () => {
    const s = resolve({ type: 'waffle', data: [...data].reverse(), sort: 'desc' });
    expect(waffleAllocation(s.options, s.points).points[0].label).toBe('Search');
  });
});

describe('waffle accessibility', () => {
  it('announces value, share and cells', () => {
    const s = resolve({ type: 'waffle', data });
    expect(waffleSeries.describeItem!(s, s.points[0], f)).toBe('Search: 38, 38% of 100, 38 cells of 100');
  });

  it('mentions what one cell is worth when it is not 1', () => {
    const s = resolve({ type: 'waffle', data: [{ label: 'Done', value: 212 }], total: 500 });
    expect(waffleSeries.describeItem!(s, s.points[0], f)).toBe('Done: 212, 42% of 500, 42 cells of 100, 1 cell = 5');
  });

  it('summarizes the grid and the shares', () => {
    const s = resolve({ type: 'waffle', data });
    expect(waffleSeries.summarize!([s], f)).toBe(
      'Waffle chart: a 10 by 10 grid of 100 cells, each cell 1. Search, Social, Direct, Email and Referral out of 100. Largest: Search, 38% (38 cells). Smallest: Referral, 8%.',
    );
  });

  it('summarizes an arc by its shape and rows', () => {
    const s = resolve({ type: 'waffle', data: [{ label: 'A', value: 230 }, { label: 'B', value: 220 }], layout: 'arc', unit: 1 });
    expect(waffleSeries.summarize!([s], f)).toMatch(/^Waffle chart: a half-circle arc of 450 cells in \d+ rows, each cell 1\./);
    const ring = resolve({ type: 'waffle', data, layout: 'arc', arcAngle: 360, arcRows: 4 });
    expect(waffleSeries.summarize!([ring], f)).toMatch(/^Waffle chart: a ring of 100 cells in 4 rows/);
  });

  it('summarizes the circle and clusters layouts', () => {
    expect(waffleSeries.summarize!([resolve({ type: 'waffle', data, layout: 'circle' })], f)).toMatch(/^Waffle chart: a circle of 100 cells, each cell 1\./);
    const goal = resolve({ type: 'waffle', data: [{ label: 'A', value: 30 }], total: 100, layout: 'clusters' });
    expect(waffleSeries.summarize!([goal], f)).toMatch(/^Waffle chart: a block of cells per category, each cell 1\./);
    expect(waffleSeries.summarize!([goal], f)).not.toMatch(/empty/);
  });

  it('tooltips show value, share and cells', () => {
    const s = resolve({ type: 'waffle', data });
    expect(waffleSeries.formatValue!(s, s.points[1], f)).toBe('24 (24%, 24 cells)');
    const pct = resolve({ type: 'waffle', data: [{ label: 'A', value: 29.8 }, { label: 'B', value: 70.2 }], valueFormatter: (v) => `${v}%` });
    expect(waffleSeries.formatValue!(pct, pct.points[0], f)).toBe('29.8% (30 cells)');
  });
});

describe('waffle legend', () => {
  it('keeps a hidden category in its place, without a share', () => {
    const s = resolve({ type: 'waffle', data }, ['Search']);
    const entries = waffleSeries.legendEntries!([s], f);
    expect(entries.map((e) => e.label)).toEqual(['Search', 'Social 39%', 'Direct 29%', 'Email 19%', 'Referral 13%']);
  });

  it('formats legend values', () => {
    const s = resolve({ type: 'waffle', data: [{ label: 'A', value: 1234.5 }], legendValue: 'value' });
    expect(waffleSeries.legendEntries!([s], f)[0].label).toBe('A 1,234.5');
  });

  it('gives negative values no share', () => {
    const s = resolve({ type: 'waffle', data: [{ label: 'A', value: 60 }, { label: 'B', value: -20 }] });
    expect(waffleSeries.legendEntries!([s], f).map((e) => e.label)).toEqual(['A 100%', 'B 0%']);
    expect(waffleSeries.formatValue!(s, s.points[1], f)).toBe('-20 (0%, 0 cells)');
  });

  it('follows the sort order with the keyboard', () => {
    const s = resolve({ type: 'waffle', data: [{ label: 'A', value: 10 }, { label: 'B', value: 50 }, { label: 'C', value: 40 }], sort: 'desc' });
    expect(waffleSeries.navOrder!(s)).toEqual([1, 2, 0]);
    expect(waffleSeries.navOrder!(resolve({ type: 'waffle', data }))).toBeNull();
  });

  it('shows whole percents, with a decimal only under 1%', () => {
    const s = resolve({ type: 'waffle', data: [{ label: 'A', value: 50 }, { label: 'B', value: 30 }, { label: 'C', value: 11.6 }, { label: 'D', value: 7.4 }, { label: 'E', value: 0.4 }, { label: 'F', value: 0.6 }] });
    expect(waffleSeries.legendEntries!([s], f).map((e) => e.label)).toEqual(['A 50%', 'B 30%', 'C 12%', 'D 7%', 'E 0.4%', 'F 0.6%']);
  });
});

describe('waffle cell keys', () => {
  /** What the renderer builds for these series (all normalized in one pass, like the chart does). */
  const build = (list: WaffleSeriesOptions[]) => {
    let index = 0;
    const ctx: NormalizeContext = { axisData: () => undefined, nextColor: () => '#3b6fe0', scheme: 'light', nextIndex: () => index++, isHidden: () => false };
    const series = list.map((o) => waffleSeries.normalize(o, ctx)[0]);
    const plot = { x: 0, y: 0, width: 600, height: 340 };
    const r = waffleSeries.createRenderer({} as never) as unknown as { build(s: unknown, c: unknown): { rects: { key: string }[]; hits: { kind: string }[] } };
    return { series, out: r.build(series, { now: 0, transition: { duration: 0, easing: 'linear', stagger: 0 }, firstRender: true, enterAnimation: true, scheme: 'light', formatter: f, plot }) };
  };
  const unique = (keys: string[]) => new Set(keys).size === keys.length;
  const tricky = [
    { label: 'A', value: 33.5 },
    { label: '~A', value: 40.25 },
    { label: 'A|0', value: 6 },
  ];

  it('gives every series its own id and cells', () => {
    const { series, out } = build([
      { type: 'waffle', data },
      { type: 'waffle', data },
    ]);
    expect(series[0].id).not.toBe(series[1].id);
    expect(unique(out.rects.map((r) => r.key))).toBe(true);
  });

  for (const layout of ['grid', 'multiples', 'bars', 'arc', 'circle', 'clusters'] as const)
    for (const updateAnimation of ['flow', 'recolor'] as const)
      it(`has unique keys: ${layout}, ${updateAnimation}`, () => {
        for (const partialCells of [false, true]) {
          const { out } = build([{ type: 'waffle', data: tricky, layout, updateAnimation, partialCells, total: 100 }]);
          expect(unique(out.rects.map((r) => r.key))).toBe(true);
        }
      });

  it('recolor keeps each cell in place when another category grows', () => {
    // Cells of B that stay must keep their keys (else they slide instead of recoloring).
    for (const layout of ['bars', 'clusters', 'multiples'] as const) {
      const before = build([{ type: 'waffle', data: [{ label: 'A', value: 30 }, { label: 'B', value: 20 }], layout, unit: 1, updateAnimation: 'recolor' }]);
      const after = build([{ type: 'waffle', data: [{ label: 'A', value: 31 }, { label: 'B', value: 20 }], layout, unit: 1, updateAnimation: 'recolor' }]);
      const keysOf = (out: typeof before.out) => new Set((out.rects as { key: string; dataIndex: number }[]).filter((r) => r.dataIndex === 1).map((r) => r.key));
      const a = keysOf(before.out);
      const b = keysOf(after.out);
      expect([...a].every((k) => b.has(k))).toBe(true);
    }
  });

  it('draws nothing without categories', () => {
    expect(build([{ type: 'waffle', data: [] }]).out.rects).toHaveLength(0);
  });

  it('a category that rounds to no cells keeps a keyboard stop', () => {
    for (const layout of ['grid', 'arc', 'circle'] as const) {
      const { out } = build([{ type: 'waffle', data: [{ label: 'Big', value: 99.6 }, { label: 'Tiny', value: 0.4 }], layout }]);
      expect(out.hits.filter((h) => h.kind === 'anchor')).toHaveLength(2);
    }
  });
});

describe('waffle rendering', () => {
  const svg = (o: Partial<WaffleSeriesOptions>) =>
    renderToSVGString({ series: [{ type: 'waffle', data, ...o } as never], legend: false, animation: false }, { series: [waffleSeries], width: 300, height: 300 });
  const cells = (s: string) => (s.match(/<(rect|path)\b/g) ?? []).length;

  it('draws one cell per unit in every layout', () => {
    expect(cells(svg({}))).toBeGreaterThanOrEqual(100);
    expect(cells(svg({ layout: 'multiples' }))).toBeGreaterThanOrEqual(500);
    expect(cells(svg({ layout: 'bars', showEmpty: false }))).toBeGreaterThanOrEqual(100);
  });

  it('the arc draws one cell per seat', () => {
    const seats = [{ label: 'A', value: 230 }, { label: 'B', value: 151 }, { label: 'C', value: 69 }];
    const arc = renderToSVGString(
      { series: [{ type: 'waffle', data: seats, layout: 'arc', unit: 1 } as never], legend: false, animation: false },
      { series: [waffleSeries], width: 600, height: 340 },
    );
    expect(cells(arc)).toBeGreaterThanOrEqual(450);
    expect(cells(arc)).toBeLessThan(460);
  });

  it('circle, clusters and horizontal bars draw one cell per unit', () => {
    expect(cells(svg({ layout: 'circle' }))).toBeGreaterThanOrEqual(100);
    expect(cells(svg({ layout: 'clusters' }))).toBeGreaterThanOrEqual(100);
    expect(cells(svg({ layout: 'bars', orientation: 'horizontal', showEmpty: false }))).toBeGreaterThanOrEqual(100);
    // Clusters hold only the categories' cells: no empty ones.
    expect(cells(svg({ layout: 'clusters', data: [{ label: 'A', value: 30 }, { label: 'B', value: 20 }], total: 100 }))).toBeLessThan(60);
  });

  it('partial cells add pieces for fractional shares', () => {
    const exact = renderToSVGString(
      {
        series: [{ type: 'waffle', data: [{ label: 'A', value: 33.5 }, { label: 'B', value: 66.5 }], partialCells: true } as never],
        legend: false,
        animation: false,
      },
      { series: [waffleSeries], width: 300, height: 300 },
    );
    // 34 pieces of A (one partial) + 67 of B (one partial) share cell 33.
    expect(cells(exact)).toBeGreaterThanOrEqual(101);
  });
});
