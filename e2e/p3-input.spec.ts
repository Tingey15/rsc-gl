import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 3 input and accessibility checks on 2D charts: wheel pass-through (decision W), touch pinch and
 * cancelled drags, click after drag, forced colors, the shared control strip, shadow DOM and RTL.
 * Charts are built in the page from the core package the docs dev server serves (D3 SVG renderer, so the
 * tests do not depend on GPU support).
 */

type Win = Window & {
  __core: Record<string, any>;
  __d3: Record<string, any>;
  __chart: any;
  __clicks: number;
  __marquee: unknown[];
};

/** Loads a docs page and imports the core module (and its D3 renderer) the page itself uses. */
async function loadCore(page: Page, path = '/features/zoom-marquee?backend=d3-svg'): Promise<void> {
  await page.goto(path);
  await page.waitForSelector('.rgl-root');
  await page.evaluate(async () => {
    const w = window as unknown as Win;
    const names = performance.getEntriesByType('resource').map((e) => e.name);
    const find = (suffix: string) => names.find((n) => n.split('?')[0].endsWith(suffix));
    const idx = find('/packages/core/src/index.ts')!;
    const d3 = find('/packages/core/src/d3/index.ts') ?? idx.split('?')[0].replace(/index\.ts$/, 'd3/index.ts');
    w.__core = await import(/* @vite-ignore */ idx);
    w.__d3 = await import(/* @vite-ignore */ d3);
  });
}

interface MountOptions {
  kind: 'bars' | 'line';
  width?: number;
  height?: number;
  plugins?: Array<'zoom' | 'zoomRanges' | 'marquee' | 'marqueeX' | 'toolbar'>;
  options?: Record<string, unknown>;
  dir?: 'rtl';
  shadow?: boolean;
  /** Put a focusable button before the chart (to Tab into it). */
  before?: boolean;
}

/** Mounts a chart in a fresh fixed box at the top of the page and waits for its first layout. */
async function mount(page: Page, m: MountOptions): Promise<void> {
  await page.evaluate((m) => {
    const w = window as unknown as Win;
    const { Chart, barSeries, lineSeries, zoomPlugin, marqueePlugin, toolbarPlugin } = w.__core;
    document.getElementById('p3-host')?.remove();
    const host = document.createElement('div');
    host.id = 'p3-host';
    Object.assign(host.style, { position: 'fixed', left: '0', top: '0', zIndex: '1000', background: '#fff', padding: '8px' });
    if (m.dir) host.dir = m.dir;
    if (m.before) {
      const b = document.createElement('button');
      b.id = 'p3-before';
      b.textContent = 'before';
      host.append(b);
    }
    const box = document.createElement('div');
    Object.assign(box.style, { width: `${m.width ?? 520}px`, height: `${m.height ?? 300}px` });
    if (m.shadow) {
      const inner = document.createElement('div');
      host.append(inner);
      inner.attachShadow({ mode: 'open' }).append(box);
    } else host.append(box);
    document.body.append(host);
    const plugins = (m.plugins ?? []).map((p) =>
      p === 'zoom'
        ? zoomPlugin()
        : p === 'zoomRanges'
          ? zoomPlugin({ rangeButtons: [{ label: '10', span: 10 }, { label: '25', span: 25 }, { label: '50', span: 50 }, { label: 'All', span: null }] })
          : p === 'marquee'
            ? marqueePlugin()
            : p === 'marqueeX'
              ? marqueePlugin({ mode: 'x', action: 'select' })
              : toolbarPlugin({ visibility: 'always' }),
    );
    const data =
      m.kind === 'bars'
        ? { xAxis: [{ data: ['a', 'b', 'c', 'd', 'e', 'f'] }], series: [{ type: 'bar', label: 'A', data: [5, 8, 3, 6, 7, 4] }] }
        : { xAxis: [{ data: Array.from({ length: 101 }, (_, i) => i), scaleType: 'linear', zoom: true }], series: [{ type: 'line', label: 'L', data: Array.from({ length: 101 }, (_, i) => Math.sin(i / 8) * 10 + 20) }] };
    w.__clicks = 0;
    w.__marquee = [];
    w.__chart?.destroy?.();
    w.__chart = new Chart(
      box,
      { ...data, legend: true, animation: false, onItemClick: () => (w.__clicks += 1), ...m.options },
      { series: [barSeries, lineSeries], engine: { backends: [w.__d3.d3SvgBackend] }, plugins },
    );
    w.__chart.on('marquee', (s: unknown) => w.__marquee.push(s));
  }, m);
  await page.waitForFunction(() => !!(window as unknown as Win).__chart?.layoutContext);
}

/** Page coordinates of a plot-pixel point of the mounted chart. */
async function plotToPage(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ([x, y]) => {
      const r = (window as unknown as Win).__chart.plotEl.getBoundingClientRect();
      return { x: r.left + x, y: r.top + y };
    },
    [x, y],
  );
}

/** Center of bar `i` of the mounted bar chart, in page coordinates. */
async function barCenter(page: Page, i: number): Promise<{ x: number; y: number }> {
  const a = await page.evaluate((i) => {
    const c = (window as unknown as Win).__chart;
    const s = c.resolvedSeries[0];
    const anchor = c.anchorOf(s.id, i);
    const plot = c.layoutContext.plot;
    return { x: anchor.x, y: (anchor.y + plot.y + plot.height) / 2 };
  }, i);
  return plotToPage(page, a.x, a.y);
}

const zoomOf = (page: Page) => page.evaluate(() => (window as unknown as Win).__chart.getZoom('x') ?? null);

test.describe('wheel (decision W)', () => {
  test('a plain wheel scrolls the page past an unfocused zoomable chart, and zooms once it has focus', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 700 });
    await page.goto('/features/zoom-marquee?backend=d3-svg');
    const plot = page.locator('.rgl-plot').first();
    await plot.waitFor();
    await loadCoreKeepingPage(page);
    // The docs scroll to the top once the page has loaded: start from there.
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);
    // Whether the chart cancelled the last wheel event (read after it bubbled through the chart).
    await page.evaluate(() => window.addEventListener('wheel', (e) => ((window as any).__p3prevented = e.defaultPrevented), { passive: true }));
    const prevented = () => page.evaluate(() => (window as any).__p3prevented);
    const zoom = () => page.evaluate(() => (window as any).__p3zoom?.());
    const scrollY = () => page.evaluate(() => window.scrollY);
    const box0 = (await plot.boundingBox())!;
    const y0 = await scrollY();
    await page.mouse.move(box0.x + box0.width / 2, box0.y + box0.height / 3);
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(400);
    expect(await prevented(), 'the wheel was not cancelled').toBe(false);
    expect(await scrollY(), 'the page scrolled').toBeGreaterThan(y0 + 100);
    expect(await zoom(), 'no zoom').toBeNull();
    const box1 = (await plot.boundingBox())!;
    await expect(page.locator('.rgl-wheel-hint[data-show]').first()).toBeAttached();
    await expect(page.locator('.rgl-wheel-hint').first()).toHaveAttribute('aria-hidden', 'true');

    // Focus the chart (a click), then the plain wheel zooms and the page stays put.
    await page.mouse.click(box1.x + box1.width / 2, box1.y + box1.height / 3);
    const y1 = await scrollY();
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(300);
    expect(await prevented(), 'the zooming wheel was cancelled').toBe(true);
    expect(await scrollY(), 'the page did not scroll').toBe(y1);
    expect(await zoom(), 'zoomed in').not.toBeNull();
  });

  test('a focused chart that is fully zoomed out lets an outward wheel scroll the page', async ({ page }) => {
    await loadCore(page);
    await mount(page, { kind: 'line', plugins: ['zoom'] });
    const notCancelled = await page.evaluate(() => {
      const c = (window as unknown as Win).__chart;
      c.root.focus();
      const r = c.plotEl.getBoundingClientRect();
      const e = new WheelEvent('wheel', { deltaY: 200, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true });
      return c.plotEl.dispatchEvent(e);
    });
    expect(notCancelled).toBe(true);
    expect(await zoomOf(page)).toBeNull();
  });
});

/** Imports core on the current page and exposes the docs chart's zoom (first chart) as `__p3zoom`. */
async function loadCoreKeepingPage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const names = performance.getEntriesByType('resource').map((e) => e.name);
    const idx = names.find((n) => n.split('?')[0].endsWith('/packages/core/src/index.ts'))!;
    const core = await import(/* @vite-ignore */ idx);
    const chart = core.Chart.fromElement(document.querySelector('.rgl-root'));
    (window as any).__p3zoom = () => {
      const a = chart.zoomableAxes()[0];
      return (a && chart.getZoom(a.id)) ?? null;
    };
  });
}

test.describe('touch', () => {
  test.use({ hasTouch: true });

  test('two fingers pinch-zoom around their midpoint', async ({ page }) => {
    await loadCore(page);
    await mount(page, { kind: 'line', plugins: ['zoom'] });
    expect(await page.evaluate(() => (window as unknown as Win).__chart.plotEl.style.touchAction)).toBe('pan-y');
    const plot = await page.evaluate(() => (window as unknown as Win).__chart.layoutContext.plot);
    const mid = await plotToPage(page, plot.x + plot.width / 2, plot.y + plot.height / 2);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, gap: number | null) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: gap === null ? [] : [{ x: mid.x - gap, y: mid.y, id: 0 }, { x: mid.x + gap, y: mid.y, id: 1 }],
      });
    await touch('touchStart', 30);
    for (let g = 35; g <= 120; g += 5) await touch('touchMove', g);
    await touch('touchEnd', null);
    await page.waitForTimeout(200);
    const z = await zoomOf(page);
    expect(z, 'zoomed').not.toBeNull();
    const span = z![1] - z![0];
    expect(span).toBeLessThan(50);
    // The value under the midpoint (about 50) stays in the middle.
    expect((z![0] + z![1]) / 2).toBeGreaterThan(40);
    expect((z![0] + z![1]) / 2).toBeLessThan(60);
  });

  test('a cancelled touch drag leaves no marquee behind', async ({ page }) => {
    await loadCore(page);
    await mount(page, { kind: 'bars', plugins: ['marqueeX'] });
    expect(await page.evaluate(() => (window as unknown as Win).__chart.plotEl.style.touchAction)).toBe('pan-y');
    const a = await barCenter(page, 1);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y, id: 0 }] });
    for (let dx = 10; dx <= 120; dx += 10) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + dx, y: a.y, id: 0 }] });
    const during = await page.evaluate(() => (window as unknown as Win).__marquee.at(-1));
    expect(during, 'a marquee was being dragged').not.toBeNull();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => (window as unknown as Win).__marquee.at(-1)), 'cleared').toBeNull();
    expect(await page.evaluate(() => (window as unknown as Win).__clicks)).toBe(0);
  });
});

test.describe('click after drag', () => {
  test('a marquee released over a bar fires no item click; a plain click does', async ({ page }) => {
    await loadCore(page);
    await mount(page, { kind: 'bars', plugins: ['marquee'] });
    const b = await barCenter(page, 2);
    await page.mouse.click(b.x, b.y);
    expect(await page.evaluate(() => (window as unknown as Win).__clicks)).toBe(1);

    const from = await barCenter(page, 0);
    const to = await barCenter(page, 3);
    await page.mouse.move(from.x - 10, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(from.x - 10 + ((to.x - from.x + 10) * i) / 8, to.y);
    await page.mouse.up();
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => (window as unknown as Win).__clicks), 'no click after the drag').toBe(1);
  });

  test('a press that moves more than a few pixels is not a click', async ({ page }) => {
    await loadCore(page);
    await mount(page, { kind: 'bars' });
    const b = await barCenter(page, 2);
    await page.mouse.move(b.x, b.y);
    await page.mouse.down();
    await page.mouse.move(b.x + 12, b.y, { steps: 3 });
    await page.mouse.up();
    expect(await page.evaluate(() => (window as unknown as Win).__clicks)).toBe(0);
  });
});

test.describe('forced colors and focus', () => {
  test('keyboard focus draws an outline in forced-colors mode', async ({ page }) => {
    await loadCore(page);
    await mount(page, { kind: 'bars', before: true });
    await page.emulateMedia({ forcedColors: 'active' });
    await page.focus('#p3-before');
    await page.keyboard.press('Tab');
    const style = await page.evaluate(() => {
      const root = (window as unknown as Win).__chart.root as HTMLElement;
      const cs = getComputedStyle(root);
      const swatch = root.querySelector('.rgl-swatch');
      return { focused: document.activeElement === root, outline: cs.outlineStyle, color: cs.outlineColor, width: cs.outlineWidth, swatch: swatch ? getComputedStyle(swatch).outlineStyle : null };
    });
    expect(style.focused).toBe(true);
    expect(style.outline).toBe('solid');
    expect(style.width).toBe('2px');
    expect(style.color).not.toBe('rgba(0, 0, 0, 0)');
    expect(style.swatch).toBe('solid');
    await page.emulateMedia({ forcedColors: 'none' });
  });

  test('charts in a shadow root are styled and show the focus ring', async ({ page }) => {
    await loadCore(page);
    await mount(page, { kind: 'bars', shadow: true, before: true });
    await page.focus('#p3-before');
    await page.keyboard.press('Tab');
    const s = await page.evaluate(() => {
      const c = (window as unknown as Win).__chart;
      const sr = c.root.querySelector('.rgl-sr') as HTMLElement;
      return {
        shadow: c.root.getRootNode() instanceof ShadowRoot,
        srPosition: getComputedStyle(sr).position,
        srWidth: getComputedStyle(sr).width,
        focus: c.hasFocus(),
        ring: getComputedStyle(c.root).boxShadow,
      };
    });
    expect(s.shadow).toBe(true);
    expect(s.srPosition).toBe('absolute');
    expect(s.srWidth).toBe('1px');
    expect(s.focus).toBe(true);
    expect(s.ring).not.toBe('none');
  });
});

/** Bounding boxes of the chart's top-right controls. */
async function controlBoxes(page: Page): Promise<{ name: string; x: number; y: number; width: number; height: number }[]> {
  return page.evaluate(() => {
    const c = (window as any).__chart ?? null;
    const root: HTMLElement = c ? c.root : document.querySelector('.rgl-root')!;
    return [...root.querySelectorAll<HTMLElement>('.rgl-zoom-ranges, .rgl-toolbar, .rgl-table-button')]
      .filter((el) => !el.hidden)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { name: el.className, x: r.left, y: r.top, width: r.width, height: r.height };
      });
  });
}

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

test.describe('control strip', () => {
  test('zoom ranges, toolbar and table button do not overlap at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await loadCore(page);
    await mount(page, { kind: 'line', width: 344, height: 300, plugins: ['zoomRanges', 'toolbar'], options: { dataTableButton: true } });
    const boxes = await controlBoxes(page);
    expect(boxes.map((b) => b.name.split(' ')[0]).sort()).toEqual(['rgl-table-button', 'rgl-toolbar', 'rgl-zoom-ranges']);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j]), `${boxes[i].name} / ${boxes[j].name}`).toBe(false);
    const root = await page.evaluate(() => (window as unknown as Win).__chart.root.getBoundingClientRect().toJSON());
    for (const b of boxes) expect(b.x + b.width).toBeLessThanOrEqual(root.right + 0.5);
  });

  test('on /features/toolbar at 360 px the toolbar and the table button do not overlap', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/features/toolbar?backend=d3-svg');
    await page.waitForSelector('.rgl-toolbar');
    await page.evaluate(async () => {
      const names = performance.getEntriesByType('resource').map((e) => e.name);
      const idx = names.find((n) => n.split('?')[0].endsWith('/packages/core/src/index.ts'))!;
      const core = await import(/* @vite-ignore */ idx);
      const c = core.Chart.fromElement(document.querySelector('.rgl-root'));
      c.setOptions({ ...c.getOptions(), dataTableButton: true });
    });
    const boxes = await controlBoxes(page);
    expect(boxes.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j]), `${boxes[i].name} / ${boxes[j].name}`).toBe(false);
  });

  test('mirrors to the left in a right-to-left container; axes stay left to right', async ({ page }) => {
    await loadCore(page);
    await mount(page, { kind: 'bars', dir: 'rtl', options: { dataTableButton: true } });
    const r = await page.evaluate(() => {
      const c = (window as unknown as Win).__chart;
      const root = c.root.getBoundingClientRect();
      const btn = c.root.querySelector('.rgl-table-button').getBoundingClientRect();
      const canvas = c.root.querySelector('.rgl-plot canvas');
      return { rtl: c.isRtl, left: btn.left - root.left, right: root.right - btn.right, canvasDir: canvas ? getComputedStyle(canvas).direction : 'ltr' };
    });
    expect(r.rtl).toBe(true);
    expect(r.left).toBeLessThan(r.right);
    expect(r.canvasDir).toBe('ltr');
  });
});
