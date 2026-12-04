// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Chart } from '../chart/chart';
import { getSyncGroup, nearestCategory, syncGroupIds } from '../chart/sync';
import { d3SvgBackend } from '../d3';
import { marqueePlugin } from '../plugins/marquee';
import { crosshairPlugin } from '../plugins/crosshair';
import { zoomPlugin } from '../plugins/zoom';
import { barSeries } from '../series/bar';
import { lineSeries } from '../series/line';
import { scatterSeries } from '../series/scatter';
import { pieSeries } from '../series/pie';
import type { ChartPlugin } from '../chart/plugin';
import type { ChartOptions } from '../types';

/* jsdom: fixed element sizes, a stub 2D context and no ResizeObserver (as in pub-parity.test.ts). */
function stubContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const state: Record<string | symbol, unknown> = { canvas, font: '12px sans-serif' };
  const noop = () => {};
  return new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'measureText') return (t: string) => ({ width: String(t).length * 6, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 3 });
      if (key === 'createLinearGradient' || key === 'createRadialGradient' || key === 'createPattern') return () => ({ addColorStop: noop });
      if (key === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (key === 'getLineDash') return () => [];
      if (key === 'getImageData') return (_x: number, _y: number, w = 1, h = 1) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
      return noop;
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

const W = 600;
const H = 300;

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

const days = Array.from({ length: 10 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)));
const values = [3, 5, 4, 6, 8, 7, 9, 6, 5, 7];

async function mount(options: ChartOptions, plugins: ChartPlugin[] = []): Promise<Chart> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const chart = new Chart(el, { animation: false, ...options }, { series: [barSeries, lineSeries, scatterSeries, pieSeries], engine: { backends: [d3SvgBackend] }, plugins });
  charts.push(chart);
  await new Promise<void>((resolve) => chart.on('ready', () => resolve()));
  return chart;
}

const lineOptions = (syncId = 'g1', extra: Partial<ChartOptions> = {}): ChartOptions => ({
  syncId,
  xAxis: [{ scaleType: 'time', data: days, zoom: true }],
  series: [{ type: 'line', id: 'visits', label: 'Visits', data: values }],
  ...extra,
});
const barOptions = (syncId = 'g1'): ChartOptions => ({
  syncId,
  xAxis: [{ scaleType: 'band', data: days }],
  series: [{ type: 'bar', id: 'orders', label: 'Orders', data: values.map((v) => v * 2) }],
});
const scatterOptions = (syncId = 'g1'): ChartOptions => ({
  syncId,
  xAxis: [{ scaleType: 'time' }],
  series: [{ type: 'scatter', id: 'deals', label: 'Deals', data: days.map((d, i) => ({ x: d, y: values[i] * 10 })) } as never],
});

/** Three linked charts: line (time axis), bars (date categories) and scatter (time axis). */
async function trio(syncId = 'g1') {
  const a = await mount(lineOptions(syncId), [zoomPlugin(), marqueePlugin({ action: 'select', modifier: 'shift' }), crosshairPlugin()]);
  const b = await mount(barOptions(syncId), [marqueePlugin({ action: 'select' })]);
  const c = await mount(scatterOptions(syncId), [crosshairPlugin()]);
  return { a, b, c };
}

const fire = (el: Element, type: string, x = 0, y = 0, init: MouseEventInit = {}) =>
  el.dispatchEvent(new MouseEvent(type, { bubbles: type !== 'pointerleave', clientX: x, clientY: y, button: 0, ...init }));
const tipOpen = (c: Chart) => c.tooltipEl.hasAttribute('data-open');
/** Plot-pixel x of a date on a chart's x axis (band centre on category axes). */
const xOf = (c: Chart, d: Date) => {
  const a = c.cartesianLayout!.xAxes[0];
  return a.scale.map(d) + a.scale.bandwidth() / 2;
};
const midY = (c: Chart) => c.layoutContext!.plot.y + c.layoutContext!.plot.height / 2;
const frame = () => new Promise((r) => setTimeout(r, 40));

describe('linked charts: hover', () => {
  it('a pointer between dates shows the nearest date category in charts with date bands', async () => {
    const { a, b } = await trio();
    // A third of the way from day 3 to day 4 on the line chart's time axis.
    fire(a.plotEl, 'pointermove', xOf(a, days[3]) + (xOf(a, days[4]) - xOf(a, days[3])) / 3, midY(a));
    expect(Number(b.linkedHover?.value)).toBe(days[3].getTime());
    expect(tipOpen(b)).toBe(true);
    const cats = days.map((d) => String(d.getTime()));
    expect(nearestCategory(cats, days[5].getTime() + 0.6 * 864e5)).toBe(6);
    expect(nearestCategory(cats, days[0].getTime() - 0.4 * 864e5)).toBe(0);
    expect(nearestCategory(cats, days[0].getTime() - 0.6 * 864e5)).toBe(-1);
    expect(nearestCategory(cats, NaN)).toBe(-1);
  });

  it('hovering one chart shows the crosshair and tooltip at the same x in the others', async () => {
    const { a, b, c } = await trio();
    fire(a.plotEl, 'pointermove', xOf(a, days[3]), midY(a));
    expect(tipOpen(a)).toBe(true);

    // Bars on date categories: the same category.
    expect(Number(b.linkedHover?.value)).toBe(days[3].getTime());
    expect(b.linkedHover!.x).toBeCloseTo(xOf(b, days[3]), 5);
    expect(tipOpen(b)).toBe(true);
    expect(b.tooltipEl.textContent).toContain('Orders');
    expect(b.tooltipEl.textContent).toContain('12');

    // Scatter on a time axis: the nearest point, highlighted, with its tooltip.
    expect(Number(c.linkedHover?.value)).toBe(days[3].getTime());
    expect(tipOpen(c)).toBe(true);
    expect(c.tooltipEl.textContent).toContain('Deals');
    expect(c.highlightedSeriesIndex).toBe(0);

    // Leaving the chart clears every linked view.
    fire(a.plotEl, 'pointerleave');
    expect(b.linkedHover).toBeNull();
    expect(c.linkedHover).toBeNull();
    expect(tipOpen(b)).toBe(false);
    expect(tipOpen(c)).toBe(false);
    expect(c.highlightedSeriesIndex).toBeNull();
  });

  it('linked highlights fire no highlight callbacks in the charts that follow', async () => {
    const onHighlightChange = vi.fn();
    const a = await mount(lineOptions());
    const c = await mount({ ...scatterOptions(), onHighlightChange });
    fire(a.plotEl, 'pointermove', xOf(a, days[5]), midY(a));
    expect(c.highlightedSeriesIndex).toBe(0);
    fire(a.plotEl, 'pointerleave');
    expect(onHighlightChange).not.toHaveBeenCalled();
  });

  it('matches by category on charts without a compatible x axis', async () => {
    const pieA = await mount({ syncId: 'cats', series: [{ type: 'pie', id: 'share', data: [{ id: 'n', label: 'North', value: 3 }, { id: 's', label: 'South', value: 5 }] } as never] });
    const bars = await mount({ syncId: 'cats', xAxis: [{ scaleType: 'band', data: ['North', 'South'] }], series: [{ type: 'bar', id: 'sales', data: [4, 6] }] });
    // A bar category hovered: the pie slice with the same name lights up.
    fire(bars.plotEl, 'pointermove', xOf(bars, 'South' as never), midY(bars));
    expect(pieA.highlightedSeriesIndex).toBe(0);
    expect(tipOpen(pieA)).toBe(true);
    expect(pieA.tooltipEl.textContent).toContain('South');
  });

  it('keyboard focus in one chart is shown, not moved, in the others; only that chart announces', async () => {
    const { a, b } = await trio();
    a.root.focus();
    a.root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(a.root);
    expect(b.linkedHover).not.toBeNull();
    const live = (c: Chart) => c.root.querySelector('[aria-live]')!.textContent;
    expect(live(a)).not.toBe('');
    expect(live(b)).toBe('');
  });
});

describe('linked charts: zoom', () => {
  it('a zoom window in one chart is applied to every compatible x axis, without echoes', async () => {
    const { a, b, c } = await trio();
    const zooms: unknown[] = [];
    a.on('zoom', (z) => zooms.push(z));
    a.setZoom('x', [days[2].getTime(), days[6].getTime()]);
    a.flushZoom();
    b.flushZoom();
    c.flushZoom();
    // Date categories: the index window of the categories inside it.
    expect(b.getZoom('x')).toEqual([2, 6]);
    expect(c.getZoom('x')).toEqual([days[2].getTime(), days[6].getTime()]);
    await frame();
    expect(zooms).toHaveLength(1);

    a.setZoom('x', null);
    a.flushZoom();
    b.flushZoom();
    c.flushZoom();
    expect(b.getZoom('x')).toBeUndefined();
    expect(c.getZoom('x')).toBeUndefined();
    await frame();
    expect(zooms).toHaveLength(2);
  });

  it('a category window maps back onto continuous axes; syncZoom: false opts out', async () => {
    const a = await mount(lineOptions('z'));
    const b = await mount(barOptions('z'));
    const c = await mount({ ...scatterOptions('z'), syncZoom: false });
    b.setZoom('x', [1, 4]);
    b.flushZoom();
    a.flushZoom();
    expect(a.getZoom('x')).toEqual([days[1].getTime(), days[4].getTime()]);
    expect(c.getZoom('x')).toBeUndefined();
  });
});

describe('linked charts: brush', () => {
  it('a brush is shared through the group store, drawn in the others, and cleared with clearMarquee', async () => {
    const { a, b, c } = await trio();
    const group = getSyncGroup('g1');
    const heard: number[] = [];
    const off = group.onSelectionChange((list) => heard.push(list.length));
    const onMarqueeEnd = vi.fn();
    b.removePlugin('marquee');
    b.addPlugin(marqueePlugin({ action: 'select', onMarqueeEnd }));
    const y = midY(b);
    fire(b.plotEl, 'pointerdown', xOf(b, days[2]) - 5, y);
    fire(b.plotEl, 'pointermove', xOf(b, days[5]) + 5, y);
    // Shown live while dragging.
    expect(group.selections).toHaveLength(1);
    expect(group.selection?.active).toBe(true);
    fire(b.plotEl, 'pointerup', xOf(b, days[5]) + 5, y);
    expect(group.selection?.active).toBe(false);
    expect(group.selection?.x.map(Number)).toEqual([days[2].getTime(), days[5].getTime()]);
    expect(group.selection?.kind).toBe('time');
    expect(group.selection?.items.length).toBe(4);
    expect(heard.length).toBeGreaterThan(0);

    // The other charts draw it as a shaded range (D3 SVG draws the overlay as SVG).
    await frame();
    expect(a.root.innerHTML).toContain('rgba(47, 111, 237, 0.12)');
    expect(c.root.innerHTML).toContain('rgba(47, 111, 237, 0.12)');

    // Clearing from any chart clears the group (and the marquee that drew it).
    expect(group.charts).toEqual([a, b, c]);
    expect(b.clearMarquee()).toBe(true);
    expect(onMarqueeEnd).toHaveBeenLastCalledWith(null);
    expect(group.selections).toHaveLength(0);
    off();
  });

  it("one brush per group by default: a new brush drops another chart's", async () => {
    const { b, c } = await trio();
    const group = getSyncGroup('g1');
    c.addPlugin(marqueePlugin({ action: 'select', mode: 'x' }));
    const y = midY(b);
    fire(b.plotEl, 'pointerdown', xOf(b, days[1]), y);
    fire(b.plotEl, 'pointermove', xOf(b, days[3]), y);
    fire(b.plotEl, 'pointerup', xOf(b, days[3]), y);
    expect(group.selections.map((e) => e.chart)).toEqual([b]);
    fire(c.plotEl, 'pointerdown', xOf(c, days[5]), midY(c));
    fire(c.plotEl, 'pointermove', xOf(c, days[8]), midY(c));
    fire(c.plotEl, 'pointerup', xOf(c, days[8]), midY(c));
    expect(group.selections.map((e) => e.chart)).toEqual([c]);
    // 'multiple' keeps both (crossfilter).
    group.selectionMode = 'multiple';
    fire(b.plotEl, 'pointerdown', xOf(b, days[1]), y);
    fire(b.plotEl, 'pointermove', xOf(b, days[3]), y);
    fire(b.plotEl, 'pointerup', xOf(b, days[3]), y);
    expect(group.selections.map((e) => e.chart)).toEqual([c, b]);
    group.clearSelection();
    expect(group.selections).toHaveLength(0);
  });
});

describe('linked charts: lifetime', () => {
  it('groups are dropped when their last chart is destroyed; destroyed charts hear nothing', async () => {
    const { a, b, c } = await trio('life');
    expect(syncGroupIds()).toContain('life');
    const spy = vi.spyOn(b as unknown as { receiveSyncHover: () => void }, 'receiveSyncHover');
    b.destroy();
    fire(a.plotEl, 'pointermove', xOf(a, days[3]), midY(a));
    expect(spy).not.toHaveBeenCalled();
    expect(getSyncGroup('life').charts).toEqual([a, c]);
    a.destroy();
    c.destroy();
    expect(syncGroupIds()).not.toContain('life');
  });

  it('charts in other groups (or none) are not affected; changing syncId moves a chart', async () => {
    const a = await mount(lineOptions('one'));
    const other = await mount(barOptions('two'));
    const none = await mount({ ...barOptions('two'), syncId: undefined });
    fire(a.plotEl, 'pointermove', xOf(a, days[3]), midY(a));
    expect(other.linkedHover).toBeNull();
    expect(none.linkedHover).toBeNull();
    a.setZoom('x', [days[2].getTime(), days[6].getTime()]);
    a.flushZoom();
    expect(other.getZoom('x')).toBeUndefined();

    fire(a.plotEl, 'pointerleave');
    other.setOptions(barOptions('one'));
    expect(other.syncGroup?.id).toBe('one');
    expect(syncGroupIds()).not.toContain('two');
    fire(a.plotEl, 'pointermove', xOf(a, days[4]), midY(a));
    expect(Number(other.linkedHover?.value)).toBe(days[4].getTime());
  });
});
