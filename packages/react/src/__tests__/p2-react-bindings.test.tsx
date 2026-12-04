// @vitest-environment jsdom
import { act, createRef, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { barSeries, crosshairPlugin, lineSeries, referenceLinesPlugin, type ChartOptions, type ChartPlugin, type SeriesDefinition } from '@rsc-gl/core';
import { FakeChart } from './p2-fake-chart';
import { GLChart, type ChartHandle } from '../GLChart';
import { ChartsEngineProvider } from '../context';
import { WorkerChart } from '../WorkerChart';
import { ChartsContainer } from '../props/charts';
import { Chart } from '../children/Chart';
import { Bar, Legend, Line } from '../children/components';

const fakes = vi.hoisted(() => ({ engineGets: 0, workerSetOptions: [] as unknown[] }));

vi.mock('@rsc-gl/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@rsc-gl/core')>();
  const { FakeChart: Fake } = await import('./p2-fake-chart');
  class FakeWorkerChart {
    setOptions(o: unknown) {
      fakes.workerSetOptions.push(o);
    }
    destroy() {}
  }
  return {
    ...actual,
    Chart: Fake,
    WorkerChart: FakeWorkerChart,
    RenderEngine: {
      get: () => {
        fakes.engineGets++;
        return {};
      },
    },
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const render = (el: ReactNode) => act(() => root.render(el));
const chart = (i = 0) => FakeChart.instances[i];
/** Lets the on-demand plugin chunk load and its effects settle. */
const flush = () =>
  act(async () => {
    await import('../lazy-plugins');
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });

beforeEach(() => {
  FakeChart.reset();
  fakes.engineGets = 0;
  fakes.workerSetOptions = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const rows = [
  { category: 'A', value: 10, series: 'Chrome', rank: 2 },
  { category: 'B', value: 20, series: 'Chrome', rank: 1 },
  { category: 'A', value: 5, series: 'Firefox', rank: 4 },
  { category: 'B', value: 8, series: 'Firefox', rank: 3 },
];

describe('A2: series types added after mount', () => {
  it('registers a Line that replaces a Bar before the options that use it', () => {
    const App = ({ line }: { line: boolean }) => <Chart data={rows}>{line ? <Line dimension="category" metric="value" /> : <Bar />}</Chart>;
    render(<App line={false} />);
    const c = chart();
    expect([...c.defs.keys()]).toEqual(['bar']);
    render(<App line />);
    expect(FakeChart.instances).toHaveLength(1);
    expect(c.defs.has('line')).toBe(true);
    expect(c.unregisteredTypes()).toEqual([]);
    const reg = c.log.findIndex((l) => l.startsWith('registerSeries:'));
    expect(reg).toBeGreaterThanOrEqual(0);
    expect(c.log.lastIndexOf('setOptions')).toBeGreaterThan(reg);
  });

  it('registers a mark added later next to an existing one', () => {
    const App = ({ more }: { more: boolean }) => (
      <Chart data={rows}>
        <Bar />
        {more && <Line dimension="category" metric="value" />}
      </Chart>
    );
    render(<App more={false} />);
    render(<App more />);
    expect(chart().unregisteredTypes()).toEqual([]);
    expect(chart().defs.has('line')).toBe(true);
  });

  it('works for ChartsContainer series added after mount', () => {
    const bar = { type: 'bar' as const, data: [1, 2, 3] };
    const line = { type: 'line' as const, data: [3, 2, 1] };
    render(<ChartsContainer series={[bar]} />);
    render(<ChartsContainer series={[bar, line]} />);
    expect(chart().defs.has('line')).toBe(true);
    expect(chart().unregisteredTypes()).toEqual([]);
  });

  it('does not re-register when the same types arrive in a new array', () => {
    const opts: ChartOptions = { series: [{ type: 'bar', data: [1, 2] }] };
    render(<GLChart options={opts} seriesTypes={[barSeries]} />);
    render(<GLChart options={opts} seriesTypes={[barSeries as SeriesDefinition<any>]} />);
    expect(chart().log.some((l) => l.startsWith('registerSeries'))).toBe(false);
    render(<GLChart options={opts} seriesTypes={[barSeries, lineSeries] as SeriesDefinition<any>[]} />);
    expect(chart().log.filter((l) => l.startsWith('registerSeries'))).toEqual(['registerSeries:bar,line']);
  });
});

describe('A3: serverSvg hydration has no entrance animation', () => {
  const opts = (data: number[]): ChartOptions => ({ series: [{ type: 'bar', data }] });
  const entranceOff = (o: Record<string, unknown>) => (o.animation as { enter?: boolean } | undefined)?.enter === false;

  it('never applies entrance-on options before the first frame, then applies options as given', () => {
    render(<GLChart options={opts([1, 2, 3])} seriesTypes={[barSeries]} serverSvg="<svg></svg>" />);
    const c = chart();
    expect(entranceOff(c.initialOptions)).toBe(true);
    // Before the fix the first options effect re-applied the options with the entrance on.
    expect(c.setOptionsCalls).toHaveLength(0);
    expect([...c.quietCalls].every(entranceOff)).toBe(true);

    // An update before the first frame stays without entrance.
    render(<GLChart options={opts([1, 2, 4])} seriesTypes={[barSeries]} serverSvg="<svg></svg>" />);
    expect(c.setOptionsCalls).toHaveLength(1);
    expect(entranceOff(c.setOptionsCalls[0])).toBe(true);

    act(() => c.emit('render', 0));
    // Equal options after the first frame: quiet, and unwrapped (no setOptions).
    render(<GLChart options={opts([1, 2, 4])} seriesTypes={[barSeries]} serverSvg="<svg></svg>" />);
    expect(c.setOptionsCalls).toHaveLength(1);
    expect(entranceOff(c.quietCalls[c.quietCalls.length - 1])).toBe(false);
    // Real changes go through as given.
    render(<GLChart options={opts([5, 6, 7])} seriesTypes={[barSeries]} serverSvg="<svg></svg>" />);
    expect(c.setOptionsCalls).toHaveLength(2);
    expect(c.setOptionsCalls[1].animation).toBeUndefined();
  });

  it('keeps the entrance for charts without server SVG', () => {
    render(<GLChart options={opts([1, 2, 3])} seriesTypes={[barSeries]} />);
    expect(chart().initialOptions.animation).toBeUndefined();
  });
});

describe('A13: children API re-renders', () => {
  const big = Array.from({ length: 3000 }, (_, i) => ({ category: `c${i}`, value: i % 17, rank: (i * 7919) % 3000, series: i % 2 ? 'Chrome' : 'Firefox' }));

  it('a parent re-render with the same data does not call setOptions (fresh children, large derived data)', () => {
    let bump = () => {};
    const App = () => {
      const [n, setN] = useState(0);
      bump = () => setN((x) => x + 1);
      return (
        <div data-n={n}>
          <Chart data={big}>
            <Bar order="rank" color="series" />
          </Chart>
        </div>
      );
    };
    render(<App />);
    const c = chart();
    const before = c.setOptionsCalls.length;
    act(() => bump());
    act(() => bump());
    expect(c.setOptionsCalls.length).toBe(before);
    expect(c.quietCalls.length).toBeGreaterThan(0);
  });

  it('skips recompiling when data and children are the same objects', () => {
    let bump = () => {};
    const marks = <Bar color="series" />;
    const App = () => {
      const [n, setN] = useState(0);
      bump = () => setN((x) => x + 1);
      return (
        <Chart data={rows} style={{ opacity: 1 - n * 0.01 }}>
          {marks}
        </Chart>
      );
    };
    render(<App />);
    const c = chart();
    const series = c.getOptions().series;
    act(() => bump());
    expect(c.getOptions().series).toBe(series);
    expect(c.setOptionsCalls).toHaveLength(0);
  });

  it('legend onMouseOut fires even when onMouseOver re-renders the parent', () => {
    const over = vi.fn();
    const out = vi.fn();
    const App = () => {
      const [hovered, setHovered] = useState<string | null>(null);
      return (
        <Chart data={rows} title={hovered ?? undefined}>
          <Bar color="series" />
          <Legend
            onMouseOver={(id) => {
              over(id);
              setHovered(id);
            }}
            onMouseOut={(id) => {
              out(id);
              setHovered(null);
            }}
          />
        </Chart>
      );
    };
    render(<App />);
    const hover = (id: string | null) => act(() => (chart().getOptions().onLegendHover as (id: string | null) => void)(id));
    hover('Chrome');
    expect(over).toHaveBeenCalledWith('Chrome');
    hover('Firefox');
    expect(out).toHaveBeenCalledWith('Chrome');
    expect(over).toHaveBeenLastCalledWith('Firefox');
    hover(null);
    expect(out).toHaveBeenLastCalledWith('Firefox');
    expect(out).toHaveBeenCalledTimes(2);
  });

  it('forwards a ref through a trellis to its first panel', () => {
    const ref = createRef<ChartHandle>();
    const data = [...rows.map((r) => ({ ...r, region: 'N' })), ...rows.map((r) => ({ ...r, region: 'S' }))];
    render(
      <Chart ref={ref} data={data}>
        <Bar trellis="region" />
      </Chart>,
    );
    expect(FakeChart.instances).toHaveLength(2);
    expect(ref.current?.chart).toBe(chart(0));
  });
});

describe('engine provider key', () => {
  const opts: ChartOptions = { series: [{ type: 'bar', data: [1] }] };
  const backend = (type: 'webgl2' | 'webgpu') => ({ type, isSupported: () => true, createDevice: async () => ({}) }) as never;

  it('inline backends arrays with the same types do not recreate the chart', () => {
    const App = ({ prefer }: { prefer?: 'webgl2' }) => (
      <ChartsEngineProvider backends={[backend('webgl2')]} prefer={prefer}>
        <GLChart options={opts} seriesTypes={[barSeries]} />
      </ChartsEngineProvider>
    );
    render(<App />);
    render(<App />);
    render(<App />);
    expect(FakeChart.instances).toHaveLength(1);
    expect(fakes.engineGets).toBe(1);
    render(<App prefer="webgl2" />);
    expect(FakeChart.instances).toHaveLength(2);
    expect(chart(0).destroyed).toBe(true);
  });

  it('the handle drops the destroyed chart when the engine changes', () => {
    const ref = createRef<ChartHandle>();
    render(
      <ChartsEngineProvider backends={[backend('webgl2')]}>
        <Chart ref={ref} data={rows}>
          <Bar />
        </Chart>
      </ChartsEngineProvider>,
    );
    expect(ref.current?.chart).toBe(chart(0));
    render(
      <ChartsEngineProvider backends={[backend('webgpu')]}>
        <Chart ref={ref} data={rows}>
          <Bar />
        </Chart>
      </ChartsEngineProvider>,
    );
    expect(ref.current?.chart).toBe(chart(1));
  });
});

describe('plugins after mount', () => {
  const base: ChartOptions = { series: [{ type: 'line', data: [1, 2, 3] }] };
  const labels = () => [...chart().plotEl.querySelectorAll('.rgl-toolbar button')].map((b) => b.getAttribute('aria-label'));

  it('toolbar items changed after mount take effect; removing the toolbar removes the plugin', async () => {
    render(<GLChart options={{ ...base, toolbar: { items: ['downloadPng'] } }} seriesTypes={[lineSeries]} />);
    await flush();
    expect(labels()).toEqual(['Download PNG']);
    render(<GLChart options={{ ...base, toolbar: { items: ['downloadPng', 'downloadSvg'] } }} seriesTypes={[lineSeries]} />);
    await flush();
    expect(labels()).toEqual(['Download PNG', 'Download SVG']);
    expect(chart().plotEl.querySelectorAll('.rgl-toolbar')).toHaveLength(1);
    expect(chart().plugins.filter((p) => p.name === 'toolbar')).toHaveLength(1);
    render(<GLChart options={base} seriesTypes={[lineSeries]} />);
    await flush();
    expect(chart().plugins.some((p) => p.name === 'toolbar')).toBe(false);
    expect(chart().plotEl.querySelector('.rgl-toolbar')).toBeNull();
  });

  it('custom toolbar actions call the latest handler without recreating the plugin', async () => {
    const first = vi.fn();
    const second = vi.fn();
    const withAction = (onClick: () => void): ChartOptions => ({ ...base, toolbar: { items: [{ id: 'a', label: 'Act', onClick }] } });
    render(<GLChart options={withAction(first)} seriesTypes={[lineSeries]} />);
    await flush();
    const plugin = chart().plugins.find((p) => p.name === 'toolbar');
    render(<GLChart options={withAction(second)} seriesTypes={[lineSeries]} />);
    await flush();
    expect(chart().plugins.find((p) => p.name === 'toolbar')).toBe(plugin);
    (chart().plotEl.querySelector('.rgl-toolbar button') as HTMLButtonElement).click();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('turning the zoom slider on after mount recreates the zoom plugin', async () => {
    const zoom = (z: boolean | { slider: boolean }): ChartOptions => ({ ...base, xAxis: [{ zoom: z }] as ChartOptions['xAxis'] });
    render(<GLChart options={zoom(true)} seriesTypes={[lineSeries]} />);
    await flush();
    const c = chart();
    const before = c.plugins.find((p) => p.name === 'zoom')!;
    expect(before.reserveBottom?.(c as never)).toBe(0);
    render(<GLChart options={zoom({ slider: true })} seriesTypes={[lineSeries]} />);
    await flush();
    const after = c.plugins.filter((p) => p.name === 'zoom');
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(before);
    expect(after[0].reserveBottom?.(c as never)).toBeGreaterThan(0);
  });

  it('plugins passed after mount are added, and removed when gone', () => {
    const ref = referenceLinesPlugin();
    const cross = crosshairPlugin();
    const opts: ChartOptions = base;
    render(<GLChart options={opts} seriesTypes={[lineSeries]} plugins={[ref]} />);
    render(<GLChart options={opts} seriesTypes={[lineSeries]} plugins={[referenceLinesPlugin(), cross]} />);
    const names = (list: ChartPlugin[]) => list.map((p) => p.name);
    expect(names(chart().plugins)).toEqual(['referenceLines', 'crosshair']);
    expect(chart().plugins[0]).toBe(ref);
    render(<GLChart options={opts} seriesTypes={[lineSeries]} plugins={[referenceLinesPlugin()]} />);
    expect(names(chart().plugins)).toEqual(['referenceLines']);
    expect(chart().log).toContain('refresh');
  });
});

describe('WorkerChart', () => {
  it('posts options only when they change structurally', async () => {
    const worker = () => ({ terminate() {} }) as unknown as Worker;
    const o = (n: number): ChartOptions => ({ series: [{ type: 'line', data: [1, 2, n] }] });
    render(<WorkerChart worker={worker} options={o(3)} />);
    render(<WorkerChart worker={worker} options={o(3)} />);
    render(<WorkerChart worker={worker} options={o(3)} />);
    expect(fakes.workerSetOptions).toHaveLength(0);
    render(<WorkerChart worker={worker} options={o(4)} />);
    expect(fakes.workerSetOptions).toHaveLength(1);
  });
});
