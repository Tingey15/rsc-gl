// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Chart } from '../chart/chart';
import { axisLabelBoxes } from '../components/axes';
import { trend } from '../data/regression';
import { d3SvgBackend } from '../d3';
import { getTheme } from '../theme/theme';
import { barSeries } from '../series/bar';
import { lineSeries } from '../series/line';
import type { ChartOptions } from '../types';

/* jsdom has no layout, no 2D canvas and no ResizeObserver: give the chart a fixed size and a stub context. */
function stubContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const state: Record<string | symbol, unknown> = { canvas, font: '12px sans-serif' };
  const noop = () => {};
  const gradient = { addColorStop: noop };
  return new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'measureText') return (t: string) => ({ width: String(t).length * 6, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 3 });
      if (key === 'createLinearGradient' || key === 'createRadialGradient' || key === 'createPattern') return () => gradient;
      if (key === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (key === 'getLineDash') return () => [];
      if (key === 'getImageData' || key === 'createImageData') return (_x: number, _y: number, w = 1, h = 1) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
      if (key === 'isPointInPath' || key === 'isPointInStroke') return () => false;
      return noop;
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

const W = 600;
const H = 400;

beforeAll(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    if (!contexts.has(this)) contexts.set(this, stubContext(this));
    return contexts.get(this)!;
  } as never;
  HTMLElement.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
});

const charts: Chart[] = [];
afterEach(() => {
  for (const c of charts.splice(0)) c.destroy();
  document.body.innerHTML = '';
});

async function mount(options: ChartOptions): Promise<Chart> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const chart = new Chart(el, { animation: false, ...options }, { series: [barSeries, lineSeries], engine: { backends: [d3SvgBackend] } });
  charts.push(chart);
  await new Promise<void>((resolve) => chart.on('ready', () => resolve()));
  return chart;
}

const bars = (extra: Record<string, unknown> = {}): ChartOptions =>
  ({
    xAxis: [{ type: 'band', data: ['A', 'B', 'C'] }],
    series: [
      { type: 'bar', id: 'one', label: 'One', data: [3, 5, 2] },
      { type: 'bar', id: 'two', label: 'Two', data: [4, 1, 6] },
    ],
    ...extra,
  }) as ChartOptions;

const fire = (el: Element, type: string, x = 0, y = 0) => el.dispatchEvent(new MouseEvent(type, { bubbles: type !== 'pointerenter' && type !== 'pointerleave', clientX: x, clientY: y }));
const items = (c: Chart) => [...c.root.querySelectorAll<HTMLElement>('.rgl-legend-item')];
/** Label boxes measured the way the stub context measures text. */
const labelBoxes = (c: Chart) => axisLabelBoxes(c.cartesianLayout!, getTheme('light'), (t) => t.length * 6);

describe('PARITY: mark hover (onMouseOver / onMouseOut on Bar, Line and Scatter)', () => {
  it('onItemHover reports the hovered datum and markIndex, then null when the pointer leaves', async () => {
    const seen: unknown[] = [];
    const data = [
      { category: 'A', value: 3 },
      { category: 'B', value: 5 },
    ];
    const c = await mount({
      xAxis: [{ scaleType: 'band', data: ['A', 'B'] }],
      series: [{ type: 'bar', id: 'one', data, dimension: 'category', metric: 'value' }],
      onItemHover: (item) => seen.push(item),
    } as ChartOptions);
    const a = c.anchorOf('one', 1)!;
    expect(a).toBeTruthy();
    // Aim inside the bar, a little below its top.
    fire(c.plotEl, 'pointermove', a.x, a.y + 10);
    expect(seen.at(-1)).toMatchObject({ seriesId: 'one', dataIndex: 1, datum: data[1], markIndex: 0 });
    fire(c.plotEl, 'pointerleave');
    expect(seen.at(-1)).toBeNull();
  });
});

describe('PARITY: legend', () => {
  it('onLegendHover reports the hovered entry id, then null on leave', async () => {
    const seen: (string | null)[] = [];
    const c = await mount(bars({ legend: { highlight: true }, onLegendHover: (id: string | null) => seen.push(id) }));
    fire(items(c)[1], 'pointerenter');
    expect(seen).toEqual(['two']);
    fire(c.root.querySelector('.rgl-legend')!, 'pointerleave');
    expect(seen).toEqual(['two', null]);
  });

  it('defaultHiddenSeries starts with those series hidden (and toggleable back on)', async () => {
    const c = await mount(bars({ legend: { toggleable: true }, defaultHiddenSeries: ['two'] }));
    expect(c.hiddenSeries).toEqual(['two']);
    expect(c.resolvedSeries.find((s) => s.id === 'two')!.hidden).toBe(true);
    const [one, two] = items(c);
    expect(one.hasAttribute('data-hidden')).toBe(false);
    expect(two.hasAttribute('data-hidden')).toBe(true);
    expect(two.getAttribute('aria-pressed')).toBe('false');
    two.click();
    expect(c.hiddenSeries).toEqual([]);
  });

  it('titleLimit and labelLimit truncate with an ellipsis and keep the full text in the title attribute', async () => {
    const c = await mount(bars({ legend: { title: 'A rather long legend title', titleLimit: 40, labelLimit: 30, labels: { one: 'First series label' } } }));
    const title = c.root.querySelector<HTMLElement>('.rgl-legend-title')!;
    expect(title.getAttribute('title')).toBe('A rather long legend title');
    expect(title.style.maxWidth).toBe('40px');
    expect(title.classList.contains('rgl-limit')).toBe(true); // .rgl-limit sets text-overflow: ellipsis
    const [one] = items(c);
    expect(one.getAttribute('title')).toBe('First series label');
    const label = one.querySelector<HTMLElement>('.rgl-legend-label')!;
    expect(label.style.maxWidth).toBe('30px');
    expect(label.classList.contains('rgl-limit')).toBe(true);
    // No inline style attributes in the markup (strict CSP): sizes go through the CSSOM.
    expect(c.root.querySelector('.rgl-legend')!.innerHTML).not.toMatch(/style="[^"]*text-overflow/);
  });

  it('a clickable legend is a group of real buttons; a static legend stays a list of listitems', async () => {
    const toggle = await mount(bars({ legend: { toggleable: true } }));
    const group = toggle.root.querySelector('.rgl-legend')!;
    expect(group.getAttribute('role')).toBe('group');
    for (const b of items(toggle)) {
      expect(b.tagName).toBe('BUTTON');
      expect(b.hasAttribute('role')).toBe(false);
      expect(b.getAttribute('aria-pressed')).toBe('true');
    }
    const clickable = await mount(bars({ legend: { toggleable: false, clickable: true } }));
    expect(clickable.root.querySelector('.rgl-legend')!.getAttribute('role')).toBe('group');
    expect(items(clickable).every((b) => b.tagName === 'BUTTON' && !b.hasAttribute('role') && !b.hasAttribute('aria-pressed'))).toBe(true);
    const fixed = await mount(bars({ legend: { toggleable: false } }));
    expect(fixed.root.querySelector('.rgl-legend')!.getAttribute('role')).toBe('list');
    expect(items(fixed).every((d) => d.tagName === 'DIV' && d.getAttribute('role') === 'listitem')).toBe(true);
  });
});

describe('PARITY: Trendline hidePartialWindows', () => {
  it('moving averages drop the partial leading windows when hidden', () => {
    const pts = [1, 2, 3, 4, 5].map((y, x) => ({ x, y }));
    expect(trend(pts, 'movingAverage-3', { partialWindows: true }).points).toHaveLength(5);
    const hidden = trend(pts, 'movingAverage-3', { partialWindows: false }).points!;
    expect(hidden).toHaveLength(3);
    expect(hidden[0]).toEqual({ x: 2, y: 2 });
  });
});

describe('PARITY: MetricRange scaleAxisToFit', () => {
  it('only widens the value axis to the range when scaleAxisToFit is on', async () => {
    const data = [
      { datetime: 1, value: 10, lo: 0, hi: 100 },
      { datetime: 2, value: 12, lo: 0, hi: 100 },
    ];
    const max = async (scaleAxisToFit: boolean) => {
      const c = await mount({ series: [{ type: 'line', id: 'l', data, metricRanges: [{ metricStart: 'lo', metricEnd: 'hi', scaleAxisToFit }] }] } as ChartOptions);
      return Number(c.cartesianLayout!.yAxes[0].scale.domain()[1]);
    };
    expect(await max(true)).toBeGreaterThanOrEqual(100);
    expect(await max(false)).toBeLessThan(100);
  });
});

describe('PARITY: Axis labelOrientation="vertical" on y axes', () => {
  it('a -90 degree tick label angle stands y-axis labels upright', async () => {
    const opts = (angle?: number) =>
      ({
        xAxis: [{ scaleType: 'band', data: ['A', 'B'] }],
        yAxis: [{ tickLabelAngle: angle }],
        series: [{ type: 'bar', id: 'one', data: [300000, 500000] }],
      }) as ChartOptions;
    const flat = labelBoxes(await mount(opts())).filter((b) => b.direction === 'y' && b.text.length > 3);
    const upright = labelBoxes(await mount(opts(-90))).filter((b) => b.direction === 'y' && b.text.length > 3);
    expect(flat.length).toBeGreaterThan(0);
    expect(upright.length).toBeGreaterThan(0);
    expect(flat.every((b) => b.width > b.height)).toBe(true);
    expect(upright.every((b) => b.height > b.width)).toBe(true);
  });
});

describe('PARITY: axis label clicks (onAxisLabelClick)', () => {
  it('a click on a tick label calls onAxisLabelClick with the axis id, value and index', async () => {
    const calls: unknown[][] = [];
    const itemClicks: unknown[] = [];
    const c = await mount(
      bars({
        xAxis: [{ id: 'x', scaleType: 'band', data: ['Alpha', 'Beta', 'Gamma'] }],
        onAxisLabelClick: (...args: unknown[]) => calls.push(args),
        onItemClick: (i: unknown) => itemClicks.push(i),
      }),
    );
    const box = labelBoxes(c).find((b) => b.axisId === 'x' && b.value === 'Beta')!;
    expect(box).toBeTruthy();
    fire(c.plotEl, 'click', box.x + box.width / 2, box.y + box.height / 2);
    expect(calls).toEqual([['x', 'Beta', 1]]);
    // Away from the labels nothing is reported.
    fire(c.plotEl, 'click', 5, 5);
    expect(calls).toHaveLength(1);
    expect(itemClicks).toHaveLength(0);
  });
});
