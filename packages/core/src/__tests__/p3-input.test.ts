// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BackendType, GpuBackend } from '@rsc-gl/gpu';
import { CLICK_SLOP, ClickGuard, watchPixelRatio, wheelDecision, wheelHintText, wheelMode, wheelPixels } from '../chart/input';
import { Chart } from '../chart/chart';
import type { ChartPlugin } from '../chart/plugin';
import { RenderEngine } from '../engine/render-engine';
import { zoomPlugin } from '../plugins/zoom';
import { marqueePlugin } from '../plugins/marquee';
import { BASE_CSS, injectCss, injectStyles, styleRootOf } from '../components/styles';
import { contrastRatio, readableTextOn } from '../theme/colors';
import { DARK_THEME, LIGHT_THEME } from '../theme/theme';
import { TooltipView } from '../components/tooltip';

describe('wheel decision (decision W)', () => {
  it('maps the zoom plugin option to a mode', () => {
    expect(wheelMode(undefined)).toBe('focus');
    expect(wheelMode(true)).toBe('focus');
    expect(wheelMode('focus')).toBe('focus');
    expect(wheelMode('always')).toBe('always');
    expect(wheelMode(false)).toBe('off');
  });

  it('zooms with focus or Ctrl / ⌘, else passes through with a hint', () => {
    const plain = { focused: false, ctrlKey: false, metaKey: false };
    expect(wheelDecision('focus', plain)).toBe('hint');
    expect(wheelDecision('focus', { ...plain, focused: true })).toBe('zoom');
    expect(wheelDecision('focus', { ...plain, ctrlKey: true })).toBe('zoom');
    expect(wheelDecision('focus', { ...plain, metaKey: true })).toBe('zoom');
    expect(wheelDecision('always', plain)).toBe('zoom');
    expect(wheelDecision('off', { focused: true, ctrlKey: true, metaKey: true })).toBe('pass');
  });

  it('scales line and page deltas to pixels and names the platform modifier', () => {
    expect(wheelPixels({ deltaY: 3, deltaMode: 1 })).toBe(48);
    expect(wheelPixels({ deltaY: -100, deltaMode: 0 })).toBe(-100);
    expect(wheelHintText(true)).toContain('⌘');
    expect(wheelHintText(false)).toContain('Ctrl');
  });
});

describe('click after drag', () => {
  it('lets clicks through and skips the click that ends a drag', () => {
    const g = new ClickGuard();
    g.down(10, 10);
    g.move(12, 11);
    g.up();
    expect(g.takeClick()).toBe(false);

    g.down(10, 10);
    g.move(10 + CLICK_SLOP + 1, 10);
    g.up();
    expect(g.takeClick()).toBe(true);
    // Only the one click.
    expect(g.takeClick()).toBe(false);

    // A drag a plugin consumed (pan, marquee) also skips it, however short.
    g.down(0, 0);
    g.consume();
    g.up();
    expect(g.takeClick()).toBe(true);

    // A new press forgets an earlier drag whose click never came.
    g.down(0, 0);
    g.move(50, 0);
    g.up();
    g.down(0, 0);
    g.up();
    expect(g.takeClick()).toBe(false);
  });
});

describe('device pixel ratio watcher', () => {
  it('re-arms the resolution query after each change and stops on dispose', () => {
    const queries: { media: string; listeners: Set<() => void> }[] = [];
    const win = {
      devicePixelRatio: 1,
      matchMedia: (media: string) => {
        const q = { media, listeners: new Set<() => void>() };
        queries.push(q);
        return { media, addEventListener: (_: string, f: () => void) => q.listeners.add(f), removeEventListener: (_: string, f: () => void) => q.listeners.delete(f) };
      },
    } as unknown as Window & typeof globalThis;
    const seen: number[] = [];
    const stop = watchPixelRatio(win, (dpr) => seen.push(dpr));
    expect(queries.map((q) => q.media)).toEqual(['(resolution: 1dppx)']);
    (win as { devicePixelRatio: number }).devicePixelRatio = 2;
    [...queries[0].listeners][0]();
    expect(seen).toEqual([2]);
    expect(queries[0].listeners.size).toBe(0);
    expect(queries[1].media).toBe('(resolution: 2dppx)');
    expect(queries[1].listeners.size).toBe(1);
    stop();
    expect(queries[1].listeners.size).toBe(0);
  });

  it('does nothing without matchMedia', () => {
    expect(() => watchPixelRatio({} as Window & typeof globalThis, () => {})()).not.toThrow();
  });
});

describe('theme contrast', () => {
  const surfaces = { light: ['#ffffff', '#f6f7f9'], dark: ['#1b1b1f', '#202024', '#111216'] };
  it('axis lines and hidden legend text keep 3:1 on both themes', () => {
    for (const [theme, bgs] of [[LIGHT_THEME, surfaces.light], [DARK_THEME, surfaces.dark]] as const) {
      for (const bg of bgs) {
        expect(contrastRatio(theme.axisColor, bg), `${theme.scheme} axis on ${bg}`).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(theme.disabledTextColor!, bg), `${theme.scheme} hidden legend on ${bg}`).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(theme.mutedTextColor, bg), `${theme.scheme} muted text on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('badge text on the focus colour reaches 4.5:1 on both themes', () => {
    for (const theme of [LIGHT_THEME, DARK_THEME]) expect(contrastRatio(readableTextOn(theme.focusRing), theme.focusRing)).toBeGreaterThanOrEqual(4.5);
    expect(readableTextOn(DARK_THEME.focusRing)).not.toBe('#ffffff');
    expect(readableTextOn(LIGHT_THEME.focusRing)).toBe('#ffffff');
  });
});

describe('style injection per root', () => {
  const shadowWith = (adopt: boolean) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    // Older browsers: no constructed style sheets, so a <style> goes into the shadow root.
    if (!adopt) Object.defineProperty(shadow, 'adoptedStyleSheets', { value: undefined });
    const inner = document.createElement('div');
    shadow.appendChild(inner);
    return { host, shadow, inner };
  };
  const sheetCount = (root: Document | ShadowRoot) => (Array.isArray(root.adoptedStyleSheets) ? root.adoptedStyleSheets.length : 0) + root.querySelectorAll('style[data-rsc-gl]').length;

  it('styles each document and shadow root once', () => {
    const { host, shadow, inner } = shadowWith(true);
    expect(styleRootOf(inner)).toBe(shadow);
    expect(styleRootOf(host)).toBe(document);
    const docBefore = sheetCount(document);
    injectStyles(inner);
    injectStyles(inner);
    expect(sheetCount(shadow)).toBe(1);
    injectStyles(host);
    injectStyles(document);
    expect(sheetCount(document) - docBefore).toBeLessThanOrEqual(1);
    injectStyles(host);
    expect(sheetCount(document)).toBe(Math.max(docBefore, 1));
    injectCss(inner, 'extra', '.x{color:red}');
    expect(sheetCount(shadow)).toBe(2);
  });

  it('falls back to a <style> with the CSP nonce in the shadow root', () => {
    const { shadow, inner } = shadowWith(false);
    injectStyles(inner, 'abc123');
    injectStyles(inner, 'abc123');
    const styles = shadow.querySelectorAll('style[data-rsc-gl="base"]');
    expect(styles.length).toBe(1);
    expect(styles[0].getAttribute('nonce')).toBe('abc123');
    expect(shadow.firstChild).toBe(styles[0]);
  });

  it('a detached node falls back to its owner document', () => {
    expect(styleRootOf(document.createElement('div'))).toBe(document);
  });

  it('keeps focus, motion and forced-colour rules in the base CSS', () => {
    expect(BASE_CSS).toMatch(/\.rgl-root:focus-visible\{outline:2px solid transparent[^}]*box-shadow/);
    expect(BASE_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\)\{\s*\.rgl-spinner\{animation:none\}/);
    const forced = BASE_CSS.slice(BASE_CSS.indexOf('@media (forced-colors: active)'));
    expect(forced).toContain('.rgl-root:focus-visible{outline:2px solid Highlight');
    expect(forced).toMatch(/\.rgl-swatch[^{]*\{[^}]*outline:1px solid CanvasText/);
    expect(forced).toMatch(/\.rgl-tooltip[^{]*\{border:1px solid CanvasText/);
    // Hidden legend entries keep readable text (no whole-item fade) and are struck through.
    expect(BASE_CSS).not.toMatch(/\.rgl-legend-item\[data-hidden\]\{opacity/);
    expect(BASE_CSS).toContain('.rgl-legend-item[data-hidden] .rgl-legend-label{text-decoration:line-through}');
  });
});

describe('RTL tooltip side', () => {
  it('opens to the left of the pointer by default in right-to-left charts', () => {
    const t = new TooltipView();
    const bounds = { width: 800, height: 400 };
    t.position(400, 200, {}, bounds);
    const ltr = Number(/translate3d\((-?\d+)px/.exec(t.el.style.transform)![1]);
    t.rtl = true;
    t.position(400, 200, {}, bounds);
    const rtl = Number(/translate3d\((-?\d+)px/.exec(t.el.style.transform)![1]);
    expect(ltr).toBeGreaterThan(400);
    expect(rtl).toBeLessThan(400);
  });
});

/* ------------------------------------------------------------------ chart wiring (no device) */

let seq = 0;
/** An engine whose device never arrives: the chart's DOM and event wiring exist, nothing renders. */
const idleEngine = () => {
  const backend: GpuBackend = { type: 'webgl2', isSupported: () => true, createDevice: () => new Promise(() => {}) };
  return RenderEngine.get({ backends: [backend], prefer: `p3-${seq++}` as BackendType });
};

beforeAll(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const pointer = (type: string, init: { id?: number; pointerType?: string; x?: number; y?: number; button?: number } = {}) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.x ?? 0, clientY: init.y ?? 0, button: init.button ?? 0 });
  Object.defineProperty(e, 'pointerId', { value: init.id ?? 1 });
  Object.defineProperty(e, 'pointerType', { value: init.pointerType ?? 'mouse' });
  return e;
};

const makeChart = (plugins: ChartPlugin[], options: Record<string, unknown> = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return new Chart(container, { series: [], ...options } as never, { series: [], engine: idleEngine(), plugins });
};

describe('chart input wiring', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('listens for the wheel only while a plugin handles it', () => {
    const add = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    const plain = makeChart([]);
    const wheelOn = (el: HTMLElement) => add.mock.calls.some((c) => c[0] === 'wheel' && add.mock.contexts[add.mock.calls.indexOf(c)] === el);
    expect(wheelOn(plain.plotEl)).toBe(false);
    const zoomed = makeChart([zoomPlugin()]);
    expect(wheelOn(zoomed.plotEl)).toBe(true);
    // Added later.
    plain.addPlugin({ name: 'wheel-test', onWheel: () => false });
    expect(wheelOn(plain.plotEl)).toBe(true);
    plain.destroy();
    zoomed.destroy();
  });

  it('cancels drags on pointercancel and lost capture, and turns two fingers into a pinch', () => {
    const calls: string[] = [];
    const plugin: ChartPlugin = {
      name: 'probe',
      onPointerDown: () => (calls.push('down'), true),
      onPointerMove: () => (calls.push('move'), true),
      onPointerUp: () => (calls.push('up'), true),
      onPointerCancel: () => void calls.push('cancel'),
      onPinch: (phase) => (calls.push(`pinch-${phase}`), true),
    };
    const c = makeChart([plugin]);
    const el = c.plotEl;
    el.dispatchEvent(pointer('pointerdown', { id: 1, pointerType: 'touch' }));
    el.dispatchEvent(pointer('pointercancel', { id: 1, pointerType: 'touch' }));
    expect(calls).toEqual(['down', 'cancel']);

    calls.length = 0;
    el.dispatchEvent(pointer('pointerdown', { id: 2, pointerType: 'touch' }));
    const lost = pointer('lostpointercapture', { id: 2, pointerType: 'touch' });
    el.dispatchEvent(lost);
    expect(calls).toEqual(['down', 'cancel']);

    calls.length = 0;
    el.dispatchEvent(pointer('pointerdown', { id: 3, pointerType: 'touch', x: 10 }));
    el.dispatchEvent(pointer('pointerdown', { id: 4, pointerType: 'touch', x: 50 }));
    el.dispatchEvent(pointer('pointermove', { id: 4, pointerType: 'touch', x: 80 }));
    el.dispatchEvent(pointer('pointerup', { id: 4, pointerType: 'touch' }));
    // The remaining finger is ignored until it lifts.
    el.dispatchEvent(pointer('pointermove', { id: 3, pointerType: 'touch', x: 20 }));
    el.dispatchEvent(pointer('pointerup', { id: 3, pointerType: 'touch' }));
    expect(calls).toEqual(['down', 'cancel', 'pinch-start', 'pinch-move', 'pinch-end']);
    c.destroy();
  });

  it('skips the click that ends a drag', () => {
    const clicks: string[] = [];
    const c = makeChart([], { onAxisClick: () => clicks.push('axis') });
    const el = c.plotEl;
    const seen: boolean[] = [];
    // The click handler runs; whether it got past the guard shows in whether it reads the plot box.
    const spy = vi.spyOn(c, 'clientToPlot');
    el.dispatchEvent(pointer('pointerdown', { x: 0, y: 0 }));
    el.dispatchEvent(pointer('pointermove', { x: 30, y: 0 }));
    el.dispatchEvent(pointer('pointerup', { x: 30, y: 0 }));
    const before = spy.mock.calls.length;
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 30 }));
    seen.push(spy.mock.calls.length > before);
    el.dispatchEvent(pointer('pointerdown', { x: 0, y: 0 }));
    el.dispatchEvent(pointer('pointerup', { x: 1, y: 0 }));
    const before2 = spy.mock.calls.length;
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 1 }));
    seen.push(spy.mock.calls.length > before2);
    expect(seen).toEqual([false, true]);
    c.destroy();
  });

  it('sets touch-action from the drag plugins', () => {
    const none = makeChart([marqueePlugin({ mode: 'xy' })]);
    expect(none.plotEl.style.touchAction).toBe('none');
    const panY = makeChart([marqueePlugin({ mode: 'x' })]);
    expect(panY.plotEl.style.touchAction).toBe('pan-y');
    const shift = makeChart([marqueePlugin({ modifier: 'shift' })]);
    expect(shift.plotEl.style.touchAction).toBe('');
    for (const c of [none, panY, shift]) c.destroy();
  });

  it('puts the data table button in the control strip and reads focus from the chart root', () => {
    const c = makeChart([], { dataTableButton: true });
    expect(c.controlStrip.querySelector('.rgl-table-button')).not.toBeNull();
    expect(c.hasFocus()).toBe(false);
    c.root.focus();
    expect(c.hasFocus()).toBe(true);
    c.destroy();
  });

  it('watches the pixel ratio and stops on destroy', () => {
    const removed: string[] = [];
    const mq = { addEventListener: vi.fn(), removeEventListener: vi.fn((t: string) => removed.push(t)) };
    const mm = vi.fn(() => mq);
    vi.stubGlobal('matchMedia', mm);
    const c = makeChart([]);
    expect(mm).toHaveBeenCalledWith(expect.stringMatching(/^\(resolution: [\d.]+dppx\)$/));
    expect(mq.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    c.destroy();
    expect(removed).toEqual(['change']);
    vi.unstubAllGlobals();
  });
});

describe('zoom plugin wheel', () => {
  /** A fake chart with one zoomable axis over [0, 100] (plot 0..100 px). */
  const fake = (focused: boolean) => {
    const zoom = new Map<string, [number, number]>();
    const plotEl = document.createElement('div');
    const root = document.createElement('div');
    root.appendChild(plotEl);
    document.body.appendChild(root);
    const axis = () => {
      const [d0, d1] = zoom.get('x') ?? [0, 100];
      return {
        id: 'x',
        options: { zoom: true },
        scale: { domain: () => [d0, d1], invert: (px: number) => d0 + ((d1 - d0) * px) / 100 },
      };
    };
    const chart = {
      root,
      plotEl,
      plugins: [],
      controlStrip: document.createElement('div'),
      layoutContext: { plot: { x: 0, y: 0, width: 100, height: 100 } },
      zoomableAxes: () => [axis()],
      fullDomain: () => [0, 100],
      getZoom: (id: string) => zoom.get(id),
      setZoom: (id: string, r: [number, number] | null) => (r ? zoom.set(id, r) : zoom.delete(id)),
      getOptions: () => ({}),
      hasFocus: () => focused,
      suppressClick: () => {},
    };
    return { chart, zoom };
  };
  const wheel = (deltaY: number, init: WheelEventInit = {}) => new WheelEvent('wheel', { deltaY, cancelable: true, ...init });

  it('passes a plain wheel through an unfocused chart and shows the hint', () => {
    const { chart, zoom } = fake(false);
    const z = zoomPlugin();
    z.attach!(chart as never);
    expect(z.onWheel!(wheel(-100), { x: 50, y: 50 })).toBe(false);
    expect(zoom.size).toBe(0);
    const hint = chart.plotEl.querySelector('.rgl-wheel-hint')!;
    expect(hint.getAttribute('aria-hidden')).toBe('true');
    expect(hint.hasAttribute('data-show')).toBe(true);
    // Ctrl (or trackpad pinch) zooms.
    expect(z.onWheel!(wheel(-100, { ctrlKey: true }), { x: 50, y: 50 })).toBe(true);
    expect(zoom.get('x')).toBeDefined();
    z.destroy!();
  });

  it('zooms a focused chart, and lets the page scroll when nothing changes', () => {
    const { chart, zoom } = fake(true);
    const z = zoomPlugin();
    z.attach!(chart as never);
    // Fully zoomed out: zooming out further changes nothing.
    expect(z.onWheel!(wheel(100), { x: 50, y: 50 })).toBe(false);
    expect(z.onWheel!(wheel(-100), { x: 50, y: 50 })).toBe(true);
    expect(zoom.get('x')![1] - zoom.get('x')![0]).toBeLessThan(100);
    z.destroy!();
  });

  it("'always' zooms without focus and `false` never does", () => {
    const a = fake(false);
    const always = zoomPlugin({ wheel: 'always' });
    always.attach!(a.chart as never);
    expect(always.onWheel!(wheel(-100), { x: 50, y: 50 })).toBe(true);
    const b = fake(true);
    const off = zoomPlugin({ wheel: false });
    off.attach!(b.chart as never);
    expect(off.onWheel!(wheel(-100, { ctrlKey: true }), { x: 50, y: 50 })).toBe(false);
    expect(b.zoom.size).toBe(0);
  });

  it('pinch zooms around the midpoint and resets on cancel', () => {
    const { chart, zoom } = fake(true);
    const z = zoomPlugin();
    z.attach!(chart as never);
    expect(z.onPinch!('start', [{ x: 40, y: 50 }, { x: 60, y: 50 }])).toBe(true);
    z.onPinch!('move', [{ x: 30, y: 50 }, { x: 70, y: 50 }]);
    const [d0, d1] = zoom.get('x')!;
    expect(d1 - d0).toBeCloseTo(50, 5);
    expect((d0 + d1) / 2).toBeCloseTo(50, 5);
    z.onPointerCancel!(pointer('pointercancel') as PointerEvent);
    // After a cancel, moves of the old gesture do nothing.
    expect(z.onPinch!('move', [{ x: 0, y: 50 }, { x: 100, y: 50 }])).toBe(false);
  });
});
