// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Chart } from '../chart/chart';
import { d3SvgBackend } from '../d3';
import { barSeries } from '../series/bar';
import { DARK_THEME, LIGHT_THEME, getTheme, resolveColorScheme, systemColorScheme, watchColorScheme } from '../theme/theme';
import { renderToSVGString } from '../svg/ssr';
import type { ChartOptions } from '../types';

/** A `prefers-color-scheme` media query the test switches by hand. */
function fakeMedia() {
  const listeners = new Set<(e: { matches: boolean }) => void>();
  const state = { dark: false };
  const mq = {
    get matches() {
      return state.dark;
    },
    media: '(prefers-color-scheme: dark)',
    addEventListener: (_t: string, l: (e: { matches: boolean }) => void) => listeners.add(l),
    removeEventListener: (_t: string, l: (e: { matches: boolean }) => void) => listeners.delete(l),
  };
  return {
    listeners,
    set(dark: boolean) {
      state.dark = dark;
      for (const l of listeners) l({ matches: dark });
    },
    matchMedia: (q: string) => (q.includes('prefers-color-scheme') ? mq : { matches: false, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
    state,
  };
}

let media: ReturnType<typeof fakeMedia>;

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
    return { left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
});

beforeEach(() => {
  media = fakeMedia();
  window.matchMedia = media.matchMedia;
});

const charts: Chart[] = [];
afterEach(() => {
  for (const c of charts.splice(0)) c.destroy();
  document.body.innerHTML = '';
});

async function mount(options: Partial<ChartOptions>): Promise<Chart> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const c = new Chart(el, { animation: false, xAxis: [{ scaleType: 'band', data: ['A', 'B'] }], series: [{ type: 'bar', id: 's', data: [1, 2] }], ...options } as ChartOptions, { series: [barSeries], engine: { backends: [d3SvgBackend] } });
  charts.push(c);
  await new Promise<void>((r) => c.on('ready', () => r()));
  return c;
}

const textVar = (c: Chart) => c.root.style.getPropertyValue('--rgl-text');

describe("colorScheme: 'auto'", () => {
  it('follows prefers-color-scheme and switches live', async () => {
    media.state.dark = true;
    const c = await mount({ colorScheme: 'auto' });
    expect(c.colorScheme).toBe('dark');
    expect(textVar(c)).toBe(DARK_THEME.textColor);
    expect(media.listeners.size).toBe(1);

    media.set(false);
    expect(c.colorScheme).toBe('light');
    expect(c.chartTheme.textColor).toBe(LIGHT_THEME.textColor);
    expect(textVar(c)).toBe(LIGHT_THEME.textColor);
    // Series were laid out again for the new scheme.
    expect(c.layoutContext?.scheme).toBe('light');
    media.set(true);
    expect(c.layoutContext?.scheme).toBe('dark');
  });

  it("theme: 'auto' does the same; overrides on top of a scheme still apply", async () => {
    media.state.dark = true;
    const c = await mount({ theme: 'auto' });
    expect(c.colorScheme).toBe('dark');
    expect(getTheme('auto', { fontSize: 20 }).fontSize).toBe(20);
    expect(getTheme('light', 'dark').scheme).toBe('dark');
  });

  it('removes its listener on destroy, and when the chart stops asking for auto', async () => {
    const c = await mount({ colorScheme: 'auto' });
    expect(media.listeners.size).toBe(1);
    c.setOptions({ ...c.getOptions(), colorScheme: 'dark' });
    expect(media.listeners.size).toBe(0);
    expect(c.colorScheme).toBe('dark');
    media.set(false);
    expect(c.colorScheme).toBe('dark');

    c.setOptions({ ...c.getOptions(), colorScheme: 'auto' });
    expect(media.listeners.size).toBe(1);
    expect(c.colorScheme).toBe('light');
    c.destroy();
    expect(media.listeners.size).toBe(0);
  });

  it('fixed schemes never listen', async () => {
    await mount({ colorScheme: 'dark' });
    await mount({});
    expect(media.listeners.size).toBe(0);
  });

  it('is light without a window (server rendering) and in SVG strings rendered there', () => {
    expect(systemColorScheme(undefined)).toBe('light');
    expect(resolveColorScheme('auto', undefined, {})).toBe('light');
    expect(watchColorScheme(() => {}, undefined)).toBeTypeOf('function');
    // In a browser renderToSVGString follows the system too.
    media.state.dark = true;
    const svg = renderToSVGString({ colorScheme: 'auto', xAxis: [{ scaleType: 'band', data: ['A'] }], series: [{ type: 'bar', data: [1] }] }, { series: [barSeries], width: 200, height: 100 });
    expect(svg).toContain('#1b1b1f');
  });
});
