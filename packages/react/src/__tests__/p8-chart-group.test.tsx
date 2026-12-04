// @vitest-environment jsdom
import { act, createRef, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Chart as EngineChart, barSeries, findSyncGroup, lineSeries, type ChartOptions, type LinkedSelectionEntry } from '@rsc-gl/core';
import { d3SvgBackend } from '@rsc-gl/core/d3';
import { GLChart, type ChartHandle } from '../GLChart';
import { ChartsEngineProvider } from '../context';
import { ChartGroup, useChartGroup, useColorScheme } from '../group';
import { Chart } from '../children/Chart';
import { Line } from '../children/components';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const W = 600;
const H = 300;

beforeAll(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({ font: '' } as Record<string | symbol, unknown>, {
      get: (t, k) =>
        k in t ? t[k] : k === 'measureText' ? (s: string) => ({ width: String(s).length * 6 }) : k === 'getLineDash' ? () => [] : k === 'getTransform' ? () => ({ a: 1, d: 1 }) : () => ({ addColorStop() {} }),
      set: (t, k, v) => ((t[k] = v), true),
    });
  } as never;
  HTMLElement.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
});

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (node: ReactNode) => act(() => root.render(<ChartsEngineProvider backends={BACKENDS}>{node}</ChartsEngineProvider>));
const BACKENDS = [d3SvgBackend];
const TYPES = [lineSeries, barSeries];
const days = Array.from({ length: 8 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)));
const line = (extra: Partial<ChartOptions> = {}): ChartOptions => ({
  animation: false,
  xAxis: [{ scaleType: 'time', data: days }],
  series: [{ type: 'line', id: 'l', data: [3, 5, 4, 6, 8, 7, 9, 6] }],
  ...extra,
});
const bars = (): ChartOptions => ({ animation: false, xAxis: [{ scaleType: 'band', data: days }], series: [{ type: 'bar', id: 'b', data: [1, 2, 3, 4, 5, 6, 7, 8] }] });

/** Waits until every handle has a laid-out engine chart. */
async function ready(...handles: { current: ChartHandle | null }[]): Promise<EngineChart[]> {
  for (let i = 0; i < 100; i++) {
    if (handles.every((h) => h.current?.chart?.cartesianLayout)) break;
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return handles.map((h) => h.current!.chart!);
}

const hoverDay = (c: EngineChart, i: number) => {
  const a = c.cartesianLayout!.xAxes[0];
  const x = a.scale.map(days[i]) + a.scale.bandwidth() / 2;
  const y = c.layoutContext!.plot.y + c.layoutContext!.plot.height / 2;
  c.plotEl.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
};

describe('<ChartGroup>', () => {
  it('links the charts inside it: hover in one shows the crosshair value and tooltip in the others', async () => {
    const a = createRef<ChartHandle>();
    const b = createRef<ChartHandle>();
    render(
      <ChartGroup syncId="react-g">
        <GLChart ref={a} options={line()} seriesTypes={TYPES} width={W} height={H} />
        <GLChart ref={b} options={bars()} seriesTypes={TYPES} width={W} height={H} />
      </ChartGroup>,
    );
    const [ca, cb] = await ready(a, b);
    expect(ca.getOptions().syncId).toBe('react-g');
    expect(findSyncGroup('react-g')?.charts).toEqual([ca, cb]);
    hoverDay(ca, 4);
    expect(Number(cb.linkedHover?.value)).toBe(days[4].getTime());
    expect(cb.tooltipEl.hasAttribute('data-open')).toBe(true);
  });

  it('a generated id links the children; a chart with its own syncId stays out', async () => {
    const a = createRef<ChartHandle>();
    const b = createRef<ChartHandle>();
    const own = createRef<ChartHandle>();
    render(
      <ChartGroup>
        <GLChart ref={a} options={line()} seriesTypes={TYPES} width={W} height={H} />
        <GLChart ref={b} options={line()} seriesTypes={TYPES} width={W} height={H} />
        <GLChart ref={own} options={line({ syncId: 'elsewhere' })} seriesTypes={TYPES} width={W} height={H} />
      </ChartGroup>,
    );
    const [ca, cb, co] = await ready(a, b, own);
    const id = ca.getOptions().syncId!;
    expect(id).toBeTruthy();
    expect(cb.getOptions().syncId).toBe(id);
    expect(co.getOptions().syncId).toBe('elsewhere');
    hoverDay(ca, 2);
    expect(cb.linkedHover).not.toBeNull();
    expect(co.linkedHover).toBeNull();
  });

  it('survives re-mounts of its charts and drops the group once everything unmounts', async () => {
    const a = createRef<ChartHandle>();
    const b = createRef<ChartHandle>();
    const tree = (key: string) => (
      <ChartGroup syncId="react-remount">
        <GLChart key={key} ref={a} options={line()} seriesTypes={TYPES} width={W} height={H} />
        <GLChart ref={b} options={line()} seriesTypes={TYPES} width={W} height={H} />
      </ChartGroup>
    );
    render(tree('one'));
    const [first] = await ready(a, b);
    render(tree('two'));
    const [ca, cb] = await ready(a, b);
    expect(ca).not.toBe(first);
    // The old chart left; the new one joined.
    expect(findSyncGroup('react-remount')?.charts).toEqual([cb, ca]);
    hoverDay(ca, 5);
    expect(Number(cb.linkedHover?.value)).toBe(days[5].getTime());
    render(null);
    expect(findSyncGroup('react-remount')).toBeUndefined();
  });

  it('children-API charts join too; useChartGroup clears the brushes and onSelectionChange hears them', async () => {
    const a = createRef<ChartHandle>();
    const b = createRef<ChartHandle>();
    const seen: LinkedSelectionEntry[][] = [];
    let api: ReturnType<typeof useChartGroup> | null = null;
    function Probe() {
      api = useChartGroup();
      return null;
    }
    const rows = days.map((d, i) => ({ datetime: d.getTime(), value: i }));
    render(
      <ChartGroup syncId="react-children" selectionMode="multiple" onSelectionChange={(list) => seen.push(list)}>
        <Probe />
        <Chart ref={a} data={rows} width={W} height={H}>
          <Line />
        </Chart>
        <GLChart ref={b} options={line()} seriesTypes={TYPES} width={W} height={H} />
      </ChartGroup>,
    );
    const [ca, cb] = await ready(a, b);
    expect(ca.getOptions().syncId).toBe('react-children');
    expect(api!.syncId).toBe('react-children');
    const group = api!.group()!;
    expect(group.selectionMode).toBe('multiple');
    // A brush reported by a chart reaches the store and the listener; clearing empties both.
    group.select(cb, { x: [days[1], days[3]], kind: 'time', items: [], active: false });
    expect(seen.at(-1)?.map((e) => e.chart)).toEqual([cb]);
    act(() => api!.clearSelection());
    expect(group.selections).toEqual([]);
    expect(seen.at(-1)).toEqual([]);
  });
});

describe('useColorScheme', () => {
  function media(dark: boolean) {
    const listeners = new Set<(e: { matches: boolean }) => void>();
    const mq = { matches: dark, addEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.add(l), removeEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.delete(l) };
    window.matchMedia = vi.fn(() => mq as unknown as MediaQueryList);
    return {
      listeners,
      set(v: boolean) {
        mq.matches = v;
        for (const l of listeners) l({ matches: v });
      },
    };
  }

  it("'auto' follows the system scheme and re-renders on change; fixed schemes do not listen", () => {
    const m = media(true);
    const seen: string[] = [];
    function Show({ scheme }: { scheme: 'light' | 'dark' | 'auto' }) {
      seen.push(useColorScheme(scheme));
      return null;
    }
    render(<Show scheme="auto" />);
    expect(seen.at(-1)).toBe('dark');
    expect(m.listeners.size).toBe(1);
    act(() => m.set(false));
    expect(seen.at(-1)).toBe('light');
    render(<Show scheme="dark" />);
    expect(seen.at(-1)).toBe('dark');
    expect(m.listeners.size).toBe(0);
  });
});
