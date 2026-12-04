// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { axisLabelBoxes, getTheme, type Chart as EngineChart } from '@rsc-gl/core';
import { d3SvgBackend } from '@rsc-gl/core/d3';
import { ChartsEngineProvider } from '../context';
import { Chart, __compile as compile, type ChartProps } from '../children/Chart';
import {
  Axis,
  Bar,
  BigNumber,
  ChartInspect,
  ChartPopover,
  ChartTooltip,
  Donut,
  DonutSummary,
  EmptyState,
  Legend,
  Line,
  MetricRange,
  Trendline,
} from '../children/components';
import * as pkg from '../index';

/* ------------------------------------------------------------------ jsdom harness */

/* jsdom has no layout, no 2D canvas and no ResizeObserver: give every element a fixed size and a stub context. */
const W = 600;
const H = 400;
/** The popover measures W - 40 by H - 40, so where it lands depends only on `containerPadding`. */
const POPOVER = { w: W - 40, h: H - 40 };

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

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
  const isPopover = (el: HTMLElement) => el.classList.contains('rgl-popover');
  Object.defineProperties(HTMLElement.prototype, {
    offsetParent: { configurable: true, get(this: HTMLElement) { return this.parentElement; } },
    offsetWidth: { configurable: true, get(this: HTMLElement) { return isPopover(this) ? POPOVER.w : W; } },
    offsetHeight: { configurable: true, get(this: HTMLElement) { return isPopover(this) ? POPOVER.h : H; } },
    clientWidth: { configurable: true, get: () => W },
    clientHeight: { configurable: true, get: () => H },
  });
});

const roots: Root[] = [];
afterEach(() => {
  act(() => roots.splice(0).forEach((r) => r.unmount()));
  document.body.innerHTML = '';
});

/** Renders a children-API chart with the D3 SVG renderer and resolves once the engine chart is ready. */
async function render(props: Omit<ChartProps, 'onReady'>): Promise<{ engine: EngineChart; host: HTMLElement }> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  let engine: EngineChart | null = null;
  let ready!: () => void;
  const isReady = new Promise<void>((resolve) => (ready = resolve));
  // Render inside act (so effects run), then wait for the engine outside it: an async act holds React's work until it returns.
  act(() => {
    root.render(
      <ChartsEngineProvider backends={backends}>
        <Chart
          animations={false}
          {...props}
          onReady={(c) => {
            engine = c;
            ready();
          }}
        />
      </ChartsEngineProvider>,
    );
  });
  await act(() => isReady);
  return { engine: engine!, host };
}
const backends = [d3SvgBackend];

const fire = (el: Element | Window, type: string, init: MouseEventInit = {}) =>
  act(() => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: type !== 'pointerenter' && type !== 'pointerleave', cancelable: true, ...init }));
  });

const rows = [
  { category: 'A', value: 10, series: 'Chrome' },
  { category: 'B', value: 20, series: 'Chrome' },
  { category: 'A', value: 5, series: 'Firefox' },
  { category: 'B', value: 8, series: 'Firefox' },
];
const legendItems = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('.rgl-legend-item')];

/* ------------------------------------------------------------------ §1 marks */

describe('PARITY: onMouseOver / onMouseOut on Bar, Line and Scatter (onItemHover)', () => {
  it('Bar onMouseOver gets the hovered datum and onMouseOut the one left', async () => {
    const over = vi.fn();
    const out = vi.fn();
    const { engine } = await render({ data: rows, children: <Bar color="series" type="dodged" onMouseOver={over} onMouseOut={out} /> });
    const a = engine.anchorOf('Chrome', 1)!;
    expect(a).toBeTruthy();
    fire(engine.plotEl, 'pointermove', { clientX: a.x, clientY: a.y + 10 });
    expect(over).toHaveBeenCalledTimes(1);
    expect(over).toHaveBeenLastCalledWith(rows[1]);
    expect(out).not.toHaveBeenCalled();
    fire(engine.plotEl, 'pointerleave');
    expect(out).toHaveBeenCalledTimes(1);
    expect(out).toHaveBeenLastCalledWith(rows[1]);
  });
});

/* ------------------------------------------------------------------ legend */

describe('PARITY: Legend', () => {
  it('maps onMouseOver / onMouseOut to the engine onLegendHover callback (over on enter, out on leave)', () => {
    const over = vi.fn();
    const out = vi.fn();
    const c = compile({ data: rows, children: [<Bar key="b" color="series" />, <Legend key="l" onMouseOver={over} onMouseOut={out} />] });
    const hover = c.options.onLegendHover!;
    expect(hover).toBeTypeOf('function');
    hover('Chrome');
    hover('Firefox');
    hover(null);
    expect(over.mock.calls).toEqual([['Chrome'], ['Firefox']]);
    expect(out.mock.calls).toEqual([['Chrome'], ['Firefox']]);
  });

  it('Legend onMouseOver fires when hovering an entry with highlight on', async () => {
    const over = vi.fn();
    const { host } = await render({ data: rows, children: [<Bar key="b" color="series" />, <Legend key="l" highlight onMouseOver={over} />] });
    fire(legendItems(host)[1], 'pointerenter');
    expect(over).toHaveBeenCalledWith('Firefox');
  });

  it('Legend onMouseOver fires on hover without the highlight prop', async () => {
    const over = vi.fn();
    const { host } = await render({ data: rows, children: [<Bar key="b" color="series" />, <Legend key="l" onMouseOver={over} />] });
    fire(legendItems(host)[1], 'pointerenter');
    expect(over).toHaveBeenCalledWith('Firefox');
  });

  it('defaultHiddenSeries maps to the engine option and starts those series hidden', async () => {
    const c = compile({ data: rows, children: [<Bar key="b" color="series" />, <Legend key="l" isToggleable defaultHiddenSeries={['Firefox']} />] });
    expect(c.options.defaultHiddenSeries).toEqual(['Firefox']);
    const { engine, host } = await render({ data: rows, children: [<Bar key="b" color="series" />, <Legend key="l" isToggleable defaultHiddenSeries={['Firefox']} />] });
    expect(engine.hiddenSeries).toEqual(['Firefox']);
    expect(legendItems(host)[1].hasAttribute('data-hidden')).toBe(true);
  });

  it('titleLimit / labelLimit reach the engine; the full text stays in the title attribute', async () => {
    const c = compile({ data: rows, children: [<Bar key="b" color="series" />, <Legend key="l" title="Browsers in use" titleLimit={50} labelLimit={20} />] });
    expect(c.options.legend).toMatchObject({ titleLimit: 50, labelLimit: 20 });
    const { host } = await render({ data: rows, children: [<Bar key="b" color="series" />, <Legend key="l" title="Browsers in use" titleLimit={50} labelLimit={20} />] });
    const title = host.querySelector<HTMLElement>('.rgl-legend-title')!;
    expect(title.style.maxWidth).toBe('50px');
    expect(title.getAttribute('title')).toBe('Browsers in use');
    const first = legendItems(host)[0];
    expect(first.querySelector<HTMLElement>('.rgl-legend-label')!.style.maxWidth).toBe('20px');
    expect(first.getAttribute('title')).toBe('Chrome');
  });

  it('legendLabels maxLength truncates and keeps the full label in the title attribute', async () => {
    const { host } = await render({ data: rows, children: [<Bar key="b" color="series" />, <Legend key="l" legendLabels={[{ seriesName: 'Chrome', label: 'Google Chrome', maxLength: 6 }]} />] });
    const first = legendItems(host)[0];
    expect(first.textContent).toBe('Googl…');
    expect(first.getAttribute('title')).toBe('Google Chrome');
  });

  it('a clickable legend is a group of buttons (no role="listitem"); a static one stays a list', async () => {
    const clickable = await render({ data: rows, children: [<Bar key="b" color="series" />, <Legend key="l" isToggleable />] });
    expect(clickable.host.querySelector('.rgl-legend')!.getAttribute('role')).toBe('group');
    expect(legendItems(clickable.host).every((b) => b.tagName === 'BUTTON' && !b.hasAttribute('role') && b.getAttribute('aria-pressed') === 'true')).toBe(true);
    const fixed = await render({ data: rows, children: [<Bar key="b" color="series" />, <Legend key="l" />] });
    expect(fixed.host.querySelector('.rgl-legend')!.getAttribute('role')).toBe('list');
    expect(legendItems(fixed.host).every((d) => d.tagName === 'DIV' && d.getAttribute('role') === 'listitem')).toBe(true);
  });
});

/* ------------------------------------------------------------------ popover */

describe('PARITY: ChartPopover', () => {
  it('containerPadding, minWidth, contentMargin and onOpenChange(true) on right-click, (false) on Escape', async () => {
    const open = vi.fn();
    const { engine, host } = await render({
      data: rows,
      children: (
        <Bar color="series" type="dodged">
          <ChartPopover rightClick containerPadding={20} minWidth={180} contentMargin={7} onOpenChange={open}>
            {(d) => <span className="pop">{String(d.series)}</span>}
          </ChartPopover>
        </Bar>
      ),
    });
    const a = engine.anchorOf('Chrome', 1)!;
    // A plain click does not open a right-click popover.
    fire(engine.plotEl, 'click', { clientX: a.x, clientY: a.y + 10 });
    expect(host.querySelector('.rgl-popover')).toBeNull();
    fire(engine.plotEl, 'contextmenu', { clientX: a.x, clientY: a.y + 10 });
    expect(open).toHaveBeenCalledWith(true);
    const pop = host.querySelector<HTMLElement>('.rgl-popover')!;
    expect(pop).toBeTruthy();
    expect(pop.querySelector('.pop')!.textContent).toBe('Chrome');
    expect(pop.style.minWidth).toBe('180px');
    expect(pop.style.padding).toBe('7px');
    // Kept `containerPadding` px inside the chart's container on both axes.
    expect(pop.style.left).toBe('20px');
    expect(pop.style.top).toBe('20px');
    expect(pop.style.visibility).toBe('visible');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(open).toHaveBeenLastCalledWith(false);
    expect(host.querySelector('.rgl-popover')).toBeNull();
  });
});

/* ------------------------------------------------------------------ marks */

describe('PARITY: marks', () => {
  it('Bar groupedPadding sets the gap between dodged bars (share of the slot)', () => {
    const c = compile({ data: rows, children: <Bar color="series" type="dodged" paddingRatio={0.4} groupedPadding={0.2} /> });
    expect(c.options.xAxis?.[0].categoryGapRatio).toBe(0.4);
    expect(c.options.xAxis?.[0].barGapRatio).toBeCloseTo(0.2 / 0.8);
    const fallback = compile({ data: rows, children: <Bar color="series" type="dodged" paddingRatio={0.4} /> });
    expect(fallback.options.xAxis?.[0].barGapRatio).toBeCloseTo(0.4 / 0.6);
  });

  it('Line isSparkline / isMethodLast: thin line with a point on the last value only', () => {
    const data = [
      { datetime: 1, value: 4 },
      { datetime: 2, value: 6 },
      { datetime: 3, value: 5 },
    ];
    const c = compile({ data, children: <Line isSparkline isMethodLast /> });
    expect(c.options.series[0]).toMatchObject({ lineWidth: 'S', showMark: 'end' });
    const plain = compile({ data, children: <Line isSparkline /> });
    expect(plain.options.series[0]).toMatchObject({ lineWidth: 'S' });
    expect((plain.options.series[0] as { showMark?: unknown }).showMark).toBeUndefined();
  });

  it('Line alternateSegmentLineType maps to the alternate dash pattern', () => {
    const data = [
      { datetime: 1, value: 4, est: false },
      { datetime: 2, value: 6, est: true },
    ];
    const c = compile({ data, children: <Line alternateSegmentKey="est" alternateSegmentLineType="dashed" /> });
    expect(c.options.series[0]).toMatchObject({ alternateField: 'est', alternateLineType: 'dashed' });
  });

  it('Trendline hidePartialWindows maps (default false)', () => {
    const data = [1, 2, 3, 4].map((v, i) => ({ datetime: i, value: v }));
    const on = compile({ data, children: <Line>{<Trendline method="movingAverage-3" hidePartialWindows />}</Line> });
    expect(on.options.trendlines?.[0]).toMatchObject({ method: 'movingAverage-3', hidePartialWindows: true });
    const off = compile({ data, children: <Line>{<Trendline method="movingAverage-3" />}</Line> });
    expect(off.options.trendlines?.[0].hidePartialWindows).toBe(false);
  });

  it('MetricRange scaleAxisToFit maps (default off) and widens the value axis only when on', async () => {
    const data = [
      { datetime: 1, value: 10, lo: 0, hi: 100 },
      { datetime: 2, value: 12, lo: 0, hi: 100 },
    ];
    const ranges = (c: ReturnType<typeof compile>) => (c.options.series[0] as { metricRanges: { scaleAxisToFit: boolean }[] }).metricRanges;
    expect(ranges(compile({ data, children: <Line>{<MetricRange metricStart="lo" metricEnd="hi" />}</Line> }))[0].scaleAxisToFit).toBe(false);
    expect(ranges(compile({ data, children: <Line>{<MetricRange metricStart="lo" metricEnd="hi" scaleAxisToFit />}</Line> }))[0].scaleAxisToFit).toBe(true);
    const max = async (fit: boolean) => {
      const { engine } = await render({ data, children: <Line>{<MetricRange metricStart="lo" metricEnd="hi" scaleAxisToFit={fit} />}</Line> });
      return Number(engine.cartesianLayout!.yAxes[0].scale.domain()[1]);
    };
    expect(await max(true)).toBeGreaterThanOrEqual(100);
    expect(await max(false)).toBeLessThan(100);
  });

  it('DonutSummary hideValue hides the value but keeps the label', () => {
    const data = [
      { series: 'A', value: 3 },
      { series: 'B', value: 7 },
    ];
    const c = compile({ data, children: <Donut color="series">{<DonutSummary label="Visitors" hideValue />}</Donut> });
    expect(c.options.series[0]).toMatchObject({ centerSubLabel: 'Visitors' });
    expect((c.options.series[0] as { centerLabel?: unknown }).centerLabel).toBeUndefined();
    const shown = compile({ data, children: <Donut color="series">{<DonutSummary label="Visitors" />}</Donut> });
    expect(shown.options.series[0]).toMatchObject({ centerLabel: '10', centerSubLabel: 'Visitors' });
  });

  it("BigNumber numberType: 'percentage' formats the value as a percent", () => {
    const data = [{ rate: 0.1 }, { rate: 0.256 }];
    const html = renderToStaticMarkup(<Chart data={data}>{<BigNumber dataKey="rate" label="Conversion" numberType="percentage" />}</Chart>);
    expect(html).toContain('26%');
    expect(html).toContain('Conversion');
    const plain = renderToStaticMarkup(<Chart data={data}>{<BigNumber dataKey="rate" label="Conversion" />}</Chart>);
    expect(plain).not.toContain('%');
  });
});

/* ------------------------------------------------------------------ exports */

describe('PARITY: exports', () => {
  it('EmptyState is exported as a standalone component', () => {
    expect(pkg.EmptyState).toBe(EmptyState);
    const html = renderToStaticMarkup(<EmptyState text="Nothing to show" height={120} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('Nothing to show');
    expect(html).toContain('height:120px');
    expect(renderToStaticMarkup(<EmptyState />)).toContain('No data found');
  });

  it('ChartInspect is an alias of ChartTooltip', () => {
    expect(pkg.ChartInspect).toBe(ChartInspect);
    const viaInspect = compile({ data: rows, children: <Bar>{<ChartInspect excludeDataKeys={['x']}>{() => 'tip'}</ChartInspect>}</Bar> });
    const viaTooltip = compile({ data: rows, children: <Bar>{<ChartTooltip excludeDataKeys={['x']}>{() => 'tip'}</ChartTooltip>}</Bar> });
    expect(viaInspect.interactions[0].tooltip).toBeTruthy();
    expect(viaInspect.options.tooltip).toEqual(viaTooltip.options.tooltip);
    expect(viaInspect.options.series[0].excludeDataKeys).toEqual(['x']);
    expect(viaInspect.options.series[0].disableTooltip).toBe(viaTooltip.options.series[0].disableTooltip);
  });
});

/* ------------------------------------------------------------------ axes */

describe('PARITY: Axis', () => {
  it('labelOrientation="vertical" on a y axis stands its labels upright', async () => {
    const data = [
      { category: 'A', value: 300000 },
      { category: 'B', value: 500000 },
    ];
    const kids = (vertical: boolean): ReactNode => [<Axis key="y" position="left" labelOrientation={vertical ? 'vertical' : undefined} />, <Bar key="b" />];
    expect(compile({ data, children: kids(true) }).options.yAxis?.[0].tickLabelAngle).toBe(-90);
    const boxes = async (vertical: boolean) => {
      const { engine } = await render({ data, children: kids(vertical) });
      return axisLabelBoxes(engine.cartesianLayout!, getTheme('light'), (t) => t.length * 6).filter((b) => b.direction === 'y' && b.text.length > 2);
    };
    const flat = await boxes(false);
    const upright = await boxes(true);
    expect(flat.length).toBeGreaterThan(0);
    expect(upright.length).toBeGreaterThan(0);
    expect(flat.every((b) => b.width > b.height)).toBe(true);
    expect(upright.every((b) => b.height > b.width)).toBe(true);
  });

  it('Axis onClick reaches the engine as onAxisLabelClick (label hit-testing)', async () => {
    const click = vi.fn();
    const data = [
      { category: 'Alpha', value: 3 },
      { category: 'Beta', value: 5 },
    ];
    const children = [<Axis key="x" position="bottom" onClick={click} />, <Bar key="b" />];
    expect(compile({ data, children }).axisLabels.get('x')?.onClick).toBe(click);
    const { engine } = await render({ data, children });
    const box = axisLabelBoxes(engine.cartesianLayout!, getTheme('light'), (t) => t.length * 6).find((b) => b.axisId === 'x' && b.value === 'Beta')!;
    expect(box).toBeTruthy();
    fire(engine.plotEl, 'click', { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 });
    expect(click).toHaveBeenCalledWith('Beta', 1);
  });
});
