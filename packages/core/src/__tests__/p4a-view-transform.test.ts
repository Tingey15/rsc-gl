import { describe, expect, it } from 'vitest';
import { axisViewTransform, layoutCartesian, rezoomAxis, scaleViewTransform } from '../components/axes';
import { getFormatter } from '../format/format';
import { applyView, composeView, IDENTITY_VIEW, invertView, type ViewTransform } from '../marks/shader-lib';
import { createScale, type DomainValue } from '../scales/scales';
import { scatterSeries } from '../series/scatter';
import { barSeries } from '../series/bar';
import type { SeriesDefinition } from '../series/types';
import { getTheme } from '../theme/theme';

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps * Math.max(1, Math.abs(b)));

/** Checks that the transform from `from` to `to` maps every value's old pixel onto its new pixel, and back. */
function checkMaps(from: ReturnType<typeof createScale>, to: ReturnType<typeof createScale>, values: DomainValue[], fromStart = 0, toStart = 0) {
  const st = scaleViewTransform(from, to, fromStart, toStart);
  expect(st).not.toBeNull();
  const [s, t] = st!;
  const view: ViewTransform = [s, 1, t, 0];
  const inv = invertView(view);
  for (const v of values) {
    const p0 = from.map(v);
    const p1 = to.map(v);
    close(applyView(view, p0, 0).x, p1);
    // Hit testing maps the pointer back through the inverse.
    close(applyView(inv, p1, 0).x, p0);
  }
  return st!;
}

describe('view transform math', () => {
  it('composes and inverts', () => {
    const a: ViewTransform = [2, 0.5, 10, -4];
    const b: ViewTransform = [3, 4, -1, 7];
    const ab = composeView(a, b);
    const p = applyView(a, applyView(b, 5, 6).x, applyView(b, 5, 6).y);
    const q = applyView(ab, 5, 6);
    close(q.x, p.x);
    close(q.y, p.y);
    const back = applyView(invertView(ab), q.x, q.y);
    close(back.x, 5);
    close(back.y, 6);
    expect(composeView(IDENTITY_VIEW, a)).toEqual(a);
  });

  it('is exact for linear axes (also reversed)', () => {
    for (const range of [
      [50, 550],
      [550, 50],
    ] as [number, number][]) {
      const from = createScale({ type: 'linear', domain: [0, 100], range, domainLimit: 'strict' });
      const to = createScale({ type: 'linear', domain: [25, 75], range, min: 25, max: 75, domainLimit: 'strict' });
      const [s] = checkMaps(from, to, [0, 10, 25, 37.5, 75, 100, -20, 140]);
      close(Math.abs(s), 2);
    }
  });

  it('is exact for log and time axes', () => {
    const lf = createScale({ type: 'log', domain: [1, 1e4], range: [0, 400], domainLimit: 'strict' });
    const lt = createScale({ type: 'log', domain: [10, 1000], range: [0, 400], min: 10, max: 1000, domainLimit: 'strict' });
    checkMaps(lf, lt, [1, 3, 10, 55, 1000, 1e4]);
    const t0 = Date.UTC(2024, 0, 1);
    const day = 864e5;
    const tf = createScale({ type: 'utc', domain: [t0, t0 + 30 * day], range: [0, 300], domainLimit: 'strict' });
    const tt = createScale({ type: 'utc', domain: [t0 + 5 * day, t0 + 12 * day], range: [0, 300], min: t0 + 5 * day, max: t0 + 12 * day, domainLimit: 'strict' });
    checkMaps(tf, tt, [t0, t0 + day, t0 + 7.5 * day, t0 + 30 * day]);
  });

  it('is exact for band axes zoomed by index, bandwidths included', () => {
    const cats = 'abcdefghij'.split('');
    const from = createScale({ type: 'band', domain: cats, range: [0, 500], paddingInner: 0.2 });
    const to = createScale({ type: 'band', domain: cats.slice(2, 6), range: [0, 500], paddingInner: 0.2 });
    const [s] = checkMaps(from, to, ['c', 'd', 'e', 'f'], 0, 2);
    close(s * from.bandwidth(), to.bandwidth());
    // Panning between two zoom windows.
    const later = createScale({ type: 'band', domain: cats.slice(4, 8), range: [0, 500], paddingInner: 0.2 });
    checkMaps(to, later, ['e', 'f'], 2, 4);
  });
});

describe('re-zooming an axis without a full layout', () => {
  const defs = new Map<string, SeriesDefinition>([
    ['scatter', scatterSeries as never],
    ['bar', barSeries as never],
  ]);
  const theme = getTheme('light');
  const formatter = getFormatter();
  const measure = (t: string) => t.length * 6;
  const base = (zoom?: Map<string, [number, number]>) =>
    layoutCartesian({
      defs,
      series: scatterSeries.normalize({ type: 'scatter', data: Array.from({ length: 50 }, (_, i) => ({ x: i * 2, y: i })) } as never, {
        nextColor: () => '#336699',
        nextIndex: (() => {
          let i = 0;
          return () => i++;
        })(),
        scheme: 'light',
        axisData: () => undefined,
        isHidden: () => false,
      }),
      width: 600,
      height: 400,
      formatter,
      theme,
      measure,
      zoom,
    });

  it('gives the scale and ticks a full layout would, and the transform between them', () => {
    const full = base();
    const xa = full.xAxes[0];
    const next = rezoomAxis(xa, [20, 40], null, { formatter, theme, measure })!;
    const ref = base(new Map([['x', [20, 40]]])).xAxes[0];
    expect(next.scale.domain().map(Number)).toEqual(ref.scale.domain().map(Number));
    expect(next.ticks.map((t) => t.value)).toEqual(ref.ticks.map((t) => t.value));
    expect(next.ticks.map((t) => t.label)).toEqual(ref.ticks.map((t) => t.label));
    const st = axisViewTransform(xa, next)!;
    for (const v of [0, 20, 33, 40, 98]) close(xa.scale.map(v) * st[0] + st[1], next.scale.map(v));
    // Back to the full domain.
    const reset = rezoomAxis(next, null, full.xAxes[0].scale.domain().map(Number) as [number, number], { formatter, theme, measure })!;
    expect(reset.scale.domain().map(Number)).toEqual(xa.scale.domain().map(Number));
  });

  it('re-zooms band axes from their full category list', () => {
    const series = barSeries.normalize({ type: 'bar', data: [1, 2, 3, 4, 5, 6] } as never, {
      nextColor: () => '#336699',
      nextIndex: () => 0,
      scheme: 'light',
      axisData: () => ['a', 'b', 'c', 'd', 'e', 'f'],
      isHidden: () => false,
    });
    const full = layoutCartesian({ defs, series, xAxis: [{ data: ['a', 'b', 'c', 'd', 'e', 'f'] }], width: 600, height: 400, formatter, theme, measure });
    const xa = full.xAxes[0];
    const next = rezoomAxis(xa, [1, 3], null, { formatter, theme, measure })!;
    const ref = layoutCartesian({ defs, series, xAxis: [{ data: ['a', 'b', 'c', 'd', 'e', 'f'] }], width: 600, height: 400, formatter, theme, measure, zoom: new Map([['x', [1, 3]]]) }).xAxes[0];
    expect(next.scale.domain()).toEqual(['b', 'c', 'd']);
    expect(next.scale.domain()).toEqual(ref.scale.domain());
    close(next.scale.map('c'), ref.scale.map('c'));
    const st = axisViewTransform(xa, next)!;
    for (const c of ['b', 'c', 'd']) close(xa.scale.map(c) * st[0] + st[1], next.scale.map(c));
  });
});
