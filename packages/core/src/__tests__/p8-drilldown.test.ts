// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BackendType, GpuBackend } from '@rsc-gl/gpu';
import { Chart } from '../chart/chart';
import { RenderEngine } from '../engine/render-engine';
import { drilldownPlugin, type DrilldownOptions } from '../plugins/drilldown';
import { sunburstSeries } from '../series/polar';
import { treemapSeries } from '../series/standalone';
import type { HitResult, ResolvedSeries } from '../series/types';
import { renderToSVGString } from '../svg/ssr';
import type { TreemapNode } from '../types-extra';

const root: TreemapNode = {
  name: 'Portfolio',
  children: [
    { name: 'Technology', children: [{ name: 'Chips', value: 42 }, { name: 'Cloud', children: [{ name: 'Storage', value: 20 }, { name: 'Compute', value: 15 }] }, { name: 'Software', value: 28 }] },
    { name: 'Health', children: [{ name: 'Pharma', value: 30 }, { name: 'Insurance', value: 9 }] },
    { name: 'Energy', value: 18 },
  ],
};

const nctx = () => {
  let i = 0;
  return { nextColor: () => '#3b6fe0', scheme: 'light' as const, nextIndex: () => i++, isHidden: () => false, axisData: () => undefined };
};

let seq = 0;
/** An engine whose device never arrives: the chart's DOM and event wiring exist, nothing renders. */
const idleEngine = () => {
  const backend: GpuBackend = { type: 'webgl2', isSupported: () => true, createDevice: () => new Promise(() => {}) };
  return RenderEngine.get({ backends: [backend], prefer: `p8-drill-${seq++}` as BackendType });
};

beforeAll(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function setup(opts: DrilldownOptions = {}, type: 'treemap' | 'sunburst' = 'treemap') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const plugin = drilldownPlugin(opts);
  const chart = new Chart(container, { series: [{ type, id: 'h', root }] } as never, { series: [treemapSeries, sunburstSeries], engine: idleEngine(), plugins: [plugin] });
  const nav = () => chart.root.querySelector('nav')!;
  const crumbs = () => [...nav().querySelectorAll('button')].map((b) => b.textContent);
  const current = () => nav().querySelector('[aria-current]')?.textContent;
  const focus = () => (chart.getOptions().series[0] as { focus?: string[] }).focus;
  return { chart, plugin, nav, crumbs, current, focus };
}

const key = (chart: Chart, k: string) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  chart.root.dispatchEvent(e);
  return e;
};

/** Points the plugin resolves hits and highlights against (the idle chart never lays out). */
function fakeSeries(chart: Chart, type: 'treemap' | 'sunburst', focus?: string[]): ResolvedSeries {
  const [s] = (type === 'treemap' ? treemapSeries : sunburstSeries).normalize({ type, id: 'h', root, focus } as never, nctx() as never);
  s.markIndex = 0;
  vi.spyOn(chart, 'resolvedSeries', 'get').mockReturnValue([s]);
  return s;
}

const hitOn = (s: ResolvedSeries, key: string): HitResult => ({ series: s, dataIndex: s.points.find((p) => p.key === key)!.index, anchor: { x: 0, y: 0 }, distance: 0 });

const click = (chart: Chart, x = 10, y = 10) => chart.plotEl.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('drilldown: series focus', () => {
  it('treemap keeps legend groups and only the nodes inside the focus', () => {
    const [all] = treemapSeries.normalize({ type: 'treemap', root } as never, nctx() as never);
    const [tech] = treemapSeries.normalize({ type: 'treemap', root, focus: ['Technology'] } as never, nctx() as never);
    expect(all.points.map((p) => p.key)).toContain('Health / Pharma');
    expect(tech.points.map((p) => p.key)).toEqual(['Technology', 'Health', 'Energy', 'Technology / Chips', 'Technology / Cloud', 'Technology / Software', 'Technology / Cloud / Storage', 'Technology / Cloud / Compute']);
    expect(tech.points.find((p) => p.key === 'Technology / Cloud')!.datum!.__path).toEqual(['Technology', 'Cloud']);
  });

  it('sunburst keeps the focused node (the center) and its descendants', () => {
    const [s] = sunburstSeries.normalize({ type: 'sunburst', root, focus: ['Technology', 'Cloud'] } as never, nctx() as never);
    expect(s.points.map((p) => p.key)).toEqual(['Technology', 'Health', 'Energy', 'Technology / Cloud', 'Technology / Cloud / Storage', 'Technology / Cloud / Compute']);
  });

  it('lays out only the focused subtree, keyed by full path', () => {
    const svg = (type: 'treemap' | 'sunburst', focus?: string[]) =>
      renderToSVGString({ series: [{ type, root, focus }] as never, animation: false }, { series: [treemapSeries, sunburstSeries], width: 600, height: 400 });
    const top = svg('treemap');
    const tech = svg('treemap', ['Technology']);
    expect(top).toContain('Pharma');
    expect(tech).toContain('Chips');
    expect(tech).toContain('Storage');
    expect(tech).not.toContain('>Pharma<');
    // A leaf or unknown name stops at the deepest group.
    expect(svg('treemap', ['Technology', 'Chips'])).toBe(tech);
    const center = svg('sunburst', ['Health']);
    expect(center).toContain('>Health<');
    expect(center).toContain('Insurance');
    expect(center).not.toContain('>Chips<');
  });
});

describe('drilldown plugin', () => {
  it('renders an accessible breadcrumb and drills with drillTo', () => {
    const onDrill = vi.fn();
    const { chart, plugin, nav, crumbs, current, focus } = setup({ onDrill });
    expect(nav().getAttribute('aria-label')).toBe('Drilldown path');
    expect(nav().querySelector('ol')).not.toBeNull();
    expect(crumbs()).toEqual(['Portfolio']);
    expect(current()).toBe('Portfolio');
    const drilled = vi.fn();
    chart.root.addEventListener('rgl-drill', (e) => drilled((e as CustomEvent).detail.path));
    plugin.drillTo(['Technology', 'Cloud']);
    expect(plugin.path).toEqual(['Technology', 'Cloud']);
    expect(focus()).toEqual(['Technology', 'Cloud']);
    expect(crumbs()).toEqual(['Portfolio', 'Technology', 'Cloud']);
    expect(current()).toBe('Cloud');
    expect(nav().querySelectorAll('[aria-current="location"]').length).toBe(1);
    expect(onDrill).toHaveBeenLastCalledWith(['Technology', 'Cloud']);
    expect(drilled).toHaveBeenLastCalledWith(['Technology', 'Cloud']);
    // Every crumb is a button (keyboard reachable); the live region hears about the change.
    expect([...nav().querySelectorAll('li > button')].every((b) => (b as HTMLButtonElement).type === 'button')).toBe(true);
    expect(chart.root.textContent).toContain('Showing Technology, Cloud');
    // Invalid paths stop at the deepest group; the same path again does nothing.
    plugin.drillTo(['Health', 'Pharma']);
    expect(plugin.path).toEqual(['Health']);
    onDrill.mockClear();
    plugin.drillTo(['Health']);
    expect(onDrill).not.toHaveBeenCalled();
    chart.destroy();
  });

  it('goes up from the breadcrumb and keeps focus on the current crumb', () => {
    const { chart, plugin, nav, crumbs } = setup({ path: ['Technology', 'Cloud'] });
    expect(plugin.path).toEqual(['Technology', 'Cloud']);
    expect(crumbs()).toEqual(['Portfolio', 'Technology', 'Cloud']);
    const tech = nav().querySelectorAll('button')[1] as HTMLButtonElement;
    tech.focus();
    tech.click();
    expect(plugin.path).toEqual(['Technology']);
    expect(crumbs()).toEqual(['Portfolio', 'Technology']);
    expect(document.activeElement?.textContent).toBe('Technology');
    expect(document.activeElement?.getAttribute('aria-current')).toBe('location');
    // Backspace inside the breadcrumb goes up too, without reaching the chart's item navigation.
    (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    expect(plugin.path).toEqual([]);
    (nav().querySelector('button') as HTMLButtonElement).click();
    expect(plugin.path).toEqual([]);
    chart.destroy();
  });

  it('goes up with Backspace and Escape on the chart, and lets them through at the top', () => {
    const { chart, plugin } = setup({ path: ['Technology', 'Cloud'] });
    expect(key(chart, 'Backspace').defaultPrevented).toBe(true);
    expect(plugin.path).toEqual(['Technology']);
    key(chart, 'Escape');
    expect(plugin.path).toEqual([]);
    expect(key(chart, 'Backspace').defaultPrevented).toBe(false);
    plugin.up();
    expect(plugin.path).toEqual([]);
    chart.destroy();
  });

  it('drills into a clicked group; a leaf drills into its group', () => {
    const { chart, plugin } = setup();
    const s = fakeSeries(chart, 'treemap');
    const hit = vi.spyOn(chart, 'hitTestAt').mockReturnValue(hitOn(s, 'Technology / Cloud / Storage'));
    click(chart);
    expect(plugin.path).toEqual(['Technology', 'Cloud']);
    // A leaf right under the focus: nothing to zoom into.
    hit.mockReturnValue(hitOn(s, 'Technology / Cloud / Compute'));
    click(chart);
    expect(plugin.path).toEqual(['Technology', 'Cloud']);
    plugin.drillTo([]);
    hit.mockReturnValue(hitOn(s, 'Technology'));
    click(chart);
    expect(plugin.path).toEqual(['Technology']);
    // A press that moved (a drag) is not a click.
    plugin.drillTo([]);
    chart.plotEl.dispatchEvent(Object.assign(new MouseEvent('pointerdown', { bubbles: true, clientX: 0, clientY: 0 }), { pointerId: 1, pointerType: 'mouse' }));
    plugin.onPointerDown!({ clientX: 0, clientY: 0 } as PointerEvent, { x: 0, y: 0 });
    click(chart, 40, 0);
    expect(plugin.path).toEqual([]);
    // Misses do nothing.
    hit.mockReturnValue(null);
    click(chart);
    expect(plugin.path).toEqual([]);
    chart.destroy();
  });

  it('sunburst: clicking the center goes back up', () => {
    const { chart, plugin } = setup({ path: ['Technology'] }, 'sunburst');
    const s = fakeSeries(chart, 'sunburst', ['Technology']);
    vi.spyOn(chart, 'hitTestAt').mockReturnValue(hitOn(s, 'Technology'));
    click(chart);
    expect(plugin.path).toEqual([]);
    chart.destroy();
  });

  it('Enter on a keyboard-focused node drills into it', () => {
    const { chart, plugin } = setup();
    const s = fakeSeries(chart, 'treemap');
    chart.emit('highlight', { seriesId: 'h', dataIndex: s.points.find((p) => p.key === 'Health')!.index });
    expect(key(chart, 'Enter').defaultPrevented).toBe(true);
    expect(plugin.path).toEqual(['Health']);
    // A leaf at the focus level: Enter is left to the chart (onItemClick).
    chart.emit('highlight', { seriesId: 'h', dataIndex: s.points.find((p) => p.key === 'Energy')!.index });
    plugin.drillTo([]);
    expect(key(chart, 'Enter').defaultPrevented).toBe(false);
    expect(plugin.path).toEqual([]);
    chart.destroy();
  });

  it('controlled: reports the path instead of changing the options, and follows the focus option', () => {
    const setPath = vi.fn();
    const { chart, plugin, crumbs, focus } = setup({ setPath });
    plugin.drillTo(['Health']);
    expect(setPath).toHaveBeenCalledWith(['Health']);
    expect(focus()).toBeUndefined();
    expect(crumbs()).toEqual(['Portfolio', 'Health']);
    // The host applies (or changes) the focus; the breadcrumb follows on the next layout.
    chart.setOptions({ series: [{ type: 'treemap', id: 'h', root, focus: ['Technology', 'Cloud'] }] } as never);
    plugin.layout!(chart, { plot: { x: 20, y: 40, width: 300, height: 200 } } as never);
    expect(crumbs()).toEqual(['Portfolio', 'Technology', 'Cloud']);
    expect(chart.root.querySelector<HTMLElement>('nav')!.style.top).toBe('12px');
    chart.destroy();
  });

  it('reserves room above the plot only with a breadcrumb, and cleans up', () => {
    const { chart, plugin } = setup({ breadcrumb: { rootLabel: 'Everything', label: 'Portfolio levels' } });
    expect(plugin.reserveTop!(chart)).toBeGreaterThan(0);
    expect(chart.root.querySelector('nav')!.getAttribute('aria-label')).toBe('Portfolio levels');
    expect(chart.root.querySelector('nav button')!.textContent).toBe('Everything');
    chart.destroy();
    const bare = drilldownPlugin({ breadcrumb: false });
    expect(bare.reserveTop!(chart)).toBe(0);
  });
});
