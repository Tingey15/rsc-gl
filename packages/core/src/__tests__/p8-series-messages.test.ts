// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { listText } from '../a11y/describe';
import { Chart } from '../chart/chart';
import { d3SvgBackend } from '../d3';
import { getFormatter } from '../format/format';
import { DEFAULT_MESSAGES, resolveMessages, withMessages, type ChartMessages } from '../i18n/messages';
import { boxplotSeries, candlestickSeries } from '../series/cartesian-extra';
import { pieSeries } from '../series/pie';
import { scatterSeries } from '../series/scatter';
import { bulletSeries, funnelSeries, sankeySeries, vennSeries } from '../series/standalone';
import { waffleSeries } from '../series/waffle';
import type { NormalizeContext, ResolvedSeries, SeriesDefinition } from '../series/types';
import type { ChartOptions } from '../types';

const f = getFormatter('en-US');

function resolve(def: SeriesDefinition<any>, options: unknown): ResolvedSeries[] {
  let index = 0;
  const ctx: NormalizeContext = { axisData: () => undefined, nextColor: () => '#3b6fe0', scheme: 'light', nextIndex: () => index++, isHidden: () => false };
  const list = def.normalize(options as never, ctx);
  def.process?.(list as never);
  return list;
}

const under = <T>(overrides: Partial<ChartMessages>, fn: () => T): T => withMessages(resolveMessages(overrides), fn);

const funnel = () => resolve(funnelSeries, { type: 'funnel', data: [{ label: 'Visit', value: 1000 }, { label: 'Cart', value: 400 }, { label: 'Buy', value: 100 }] });
const sankey = () => resolve(sankeySeries, { type: 'sankey', links: [{ source: 'A', target: 'B', value: 5 }, { source: 'A', target: 'C', value: 3 }] });
const waffle = () => resolve(waffleSeries, { type: 'waffle', data: [{ label: 'Bus', value: 50 }, { label: 'Car', value: 30 }, { label: 'Walk', value: 20 }] });

describe('series summary messages', () => {
  it('defaults keep the English wording', () => {
    expect(funnelSeries.summarize!(funnel() as never, f)).toBe('3 stages from Visit (1,000) to Buy (100), 10% overall. Biggest drop: Cart to Buy, 25% continue.');
    expect(sankeySeries.describeItem!(sankey()[0] as never, sankey()[0].points[3], f)).toBe('From A to B, 5');
    expect(listText(['A', 'B', 'C'])).toBe('A, B and C');
    expect(DEFAULT_MESSAGES.list(['A', 'B'])).toBe('A and B');
  });

  it('overriding a summary message changes the description', () => {
    const de: Partial<ChartMessages> = {
      funnelSummary: ({ stages, first, last, overall }) => `${stages}: ${first} bis ${last}, insgesamt ${overall}.`,
      plural: (count, n, word) => `${count} ${word === 'stage' ? (n === 1 ? 'Stufe' : 'Stufen') : word}`,
      list: (items) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} und ${items[items.length - 1]}`),
      flowItem: (from, to, value) => `Von ${from} nach ${to}, ${value}`,
      waffleSummary: ({ names, total }) => `Waffel: ${names} von ${total}.`,
    };
    under(de, () => {
      expect(funnelSeries.summarize!(funnel() as never, f)).toBe('3 Stufen: Visit bis Buy, insgesamt 10%.');
      expect(listText(['A', 'B', 'C'])).toBe('A, B und C');
      const [s] = sankey();
      expect(sankeySeries.describeItem!(s as never, s.points[3], f)).toBe('Von A nach B, 5');
      // The summary embeds the localized flow sentence and list.
      expect(sankeySeries.summarize!([s] as never, f)).toContain('Von A nach B, 5');
      expect(sankeySeries.summarize!([s] as never, f)).toContain('B und C');
      expect(waffleSeries.summarize!(waffle() as never, f)).toBe('Waffel: Bus, Car und Walk von 100.');
    });
    // Outside the override the defaults apply again.
    expect(listText(['A', 'B', 'C'])).toBe('A, B and C');
  });

  it('item sentences use the catalog', () => {
    const [pie] = resolve(pieSeries, { type: 'pie', data: [{ label: 'X', value: 3 }, { label: 'Y', value: 1 }] });
    expect(pieSeries.describeItem!(pie as never, pie.points[0], f)).toBe('X, 75%, 3 of 4');
    expect(under({ of: (part, whole) => `${part} von ${whole}` }, () => pieSeries.describeItem!(pie as never, pie.points[0], f))).toBe('X, 75%, 3 von 4');

    const [bullet] = resolve(bulletSeries, { type: 'bullet', data: [{ label: 'Rev', value: 80, target: 100 }] });
    expect(bulletSeries.describeItem!(bullet as never, bullet.points[0], f)).toBe('Rev: 80, below target 100 by 20 (80% of target)');
    expect(under({ bulletItem: ({ name, value, target }) => `${name}: ${value} / Ziel ${target}` }, () => bulletSeries.describeItem!(bullet as never, bullet.points[0], f))).toBe('Rev: 80 / Ziel 100');

    const [candle] = resolve(candlestickSeries, { type: 'candlestick', data: [{ date: 'Mon', open: 1, high: 3, low: 0.5, close: 2 }] });
    expect(under({ candleDirection: (d) => ({ up: 'steigend', down: 'fallend', unchanged: 'gleich' })[d] }, () => candlestickSeries.describeItem!(candle as never, candle.points[0], f))).toMatch(/, steigend$/);

    const [box] = resolve(boxplotSeries, { type: 'boxplot', data: [{ category: 'A', min: 2, q1: 10, median: 14, q3: 18, max: 25 }] });
    expect(under({ boxItem: ({ x, median }) => `${x}: Median ${median}` }, () => boxplotSeries.describeItem!(box as never, box.points[0], f))).toBe('A: Median 14');

    const [sc] = resolve(scatterSeries, { type: 'scatter', label: 'P', data: [{ x: 1, y: 2 }, { x: 2, y: 4 }, { x: 3, y: 6 }] });
    expect(under({ scatterSummary: ({ series, points }) => `${series}: ${points}` }, () => scatterSeries.summarize!([sc] as never, f))).toBe('P: 3 points');

    const [venn] = resolve(vennSeries, { type: 'venn', sets: [{ sets: ['A'], size: 10 }, { sets: ['B'], size: 8 }, { sets: ['A', 'B'], size: 3 }] });
    expect(under({ vennSummary: ({ sets, overlaps }) => `${sets} / ${overlaps}` }, () => vennSeries.summarize!([venn] as never, f))).toBe('2 sets / 1 overlap');
  });
});

/* ---------------------------------------------------------------- end to end */

beforeAll(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({ font: '' } as Record<string | symbol, unknown>, {
      get: (t, k) => (k in t ? t[k] : k === 'measureText' ? (s: string) => ({ width: s.length * 6 }) : k === 'getLineDash' ? () => [] : () => ({ addColorStop() {} })),
      set: (t, k, v) => ((t[k] = v), true),
    });
  } as never;
  HTMLElement.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 0, right: 500, bottom: 300, width: 500, height: 300, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
});

const charts: Chart[] = [];
afterEach(() => {
  for (const c of charts.splice(0)) c.destroy();
  document.body.innerHTML = '';
});

describe('messages option reaches series summaries', () => {
  it('a funnel chart describes itself with the overridden summary', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const options = {
      animation: false,
      series: [{ type: 'funnel', data: [{ label: 'Visit', value: 1000 }, { label: 'Buy', value: 100 }] }],
      messages: { funnelSummary: ({ first, last, overall }: { first: string; last: string; overall: string }) => `Trichter von ${first} bis ${last}: ${overall}.` },
    } as unknown as ChartOptions;
    const c = new Chart(el, options, { series: [funnelSeries], engine: { backends: [d3SvgBackend] } });
    charts.push(c);
    await new Promise<void>((r) => c.on('ready', () => r()));
    expect(c.describe()).toContain('Trichter von Visit bis Buy: 10%.');
    c.setOptions({ ...c.getOptions(), messages: undefined });
    expect(c.describe()).toContain('2 stages from Visit (1,000) to Buy (100), 10% overall.');
  });
});
