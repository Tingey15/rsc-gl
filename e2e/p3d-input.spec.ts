import { expect, test, type Page } from '@playwright/test';
import { collectProblems } from './helpers';

/** Camera of the first 3D chart on the page, read through the page's own copy of the 3D module. */
async function camera(page: Page): Promise<{ azimuth: number; elevation: number; distance: number }> {
  return page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .find((n) => /three-d\/src\/chart3d\.ts/.test(n));
    if (!url) throw new Error('3D module not found');
    const m = (await import(/* @vite-ignore */ url)) as { Chart3D: { fromElement(el: Element | null): { cameraState: { azimuth: number; elevation: number; distance: number } } | undefined } };
    const c = m.Chart3D.fromElement(document.querySelector('.rgl-root3d'));
    if (!c) throw new Error('no 3D chart');
    return c.cameraState;
  });
}

/** Records whether the last wheel event that reached the window was cancelled (i.e. did not scroll the page). */
async function watchWheel(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __wheel: boolean[] };
    w.__wheel = [];
    window.addEventListener('wheel', (e) => w.__wheel.push(e.defaultPrevented), { passive: true });
  });
}
const wheelLog = (page: Page) => page.evaluate(() => (window as unknown as { __wheel: boolean[] }).__wheel.splice(0));

test('3D bars: wheel needs focus or Ctrl, pinch zooms, no console errors', async ({ page }) => {
  const problems = collectProblems(page);
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.goto('/3d/bars?backend=webgl2');
  const root = page.locator('.rgl-root3d').first();
  await expect(root).toHaveAttribute('data-renderer', 'webgl2');
  await root.scrollIntoViewIfNeeded();
  // Let the entrance finish.
  await page.waitForTimeout(500);
  await watchWheel(page);
  const box = (await root.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);

  // Plain wheel over the unfocused chart: the page gets the event, the camera stays, the hint shows.
  const before = await camera(page);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(100);
  expect(await wheelLog(page)).toEqual([false]);
  expect((await camera(page)).distance).toBeCloseTo(before.distance, 6);
  await expect(root.locator('.rgl-wheel-hint')).toHaveCSS('opacity', '1');

  // Ctrl + wheel zooms (and is taken from the page).
  const box2 = (await root.boundingBox())!;
  await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
  const d0 = (await camera(page)).distance;
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200);
  await page.keyboard.up('Control');
  await page.waitForTimeout(100);
  expect(await wheelLog(page)).toEqual([true]);
  const d1 = (await camera(page)).distance;
  expect(d1).toBeLessThan(d0);

  // Focused (tabbed to): the plain wheel zooms.
  await root.focus();
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(100);
  expect(await wheelLog(page)).toEqual([true]);
  expect((await camera(page)).distance).toBeGreaterThan(d1);
  await root.evaluate((el) => (el as HTMLElement).blur());

  // Two-finger pinch (CDP touch events): fingers moving apart zoom in.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const b = (await root.boundingBox())!;
  const mx = b.x + b.width / 2;
  const my = b.y + b.height / 2;
  const pts = (gap: number) => [
    { x: mx - gap, y: my, id: 1 },
    { x: mx + gap, y: my, id: 2 },
  ];
  const p0 = await camera(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(30) });
  for (let g = 40; g <= 120; g += 10) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(g) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(100);
  const p1 = await camera(page);
  expect(p1.distance).toBeLessThan(p0.distance * 0.8);
  // Pure pinch: the orbit angle does not jump.
  expect(Math.abs(p1.azimuth - p0.azimuth)).toBeLessThan(1);

  // One finger orbits.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: mx, y: my, id: 3 }] });
  for (let dx = 10; dx <= 60; dx += 10) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: mx + dx, y: my, id: 3 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(100);
  expect(Math.abs((await camera(page)).azimuth - p1.azimuth)).toBeGreaterThan(5);

  expect(problems).toEqual([]);
});

test('3D bars: the GPU hover pick finds a bar', async ({ page }) => {
  const problems = collectProblems(page);
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.goto('/3d/bars?backend=webgl2');
  const root = page.locator('.rgl-root3d').first();
  await expect(root).toHaveAttribute('data-renderer', 'webgl2');
  await root.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  const b = (await root.boundingBox())!;
  // Sweep the middle of the chart until the GPU pick finds a bar (its tooltip shows).
  const tooltip = root.locator(':scope > div[style*="pointer-events: none"][style*="z-index: 5"]');
  let found = false;
  for (let i = 0; i < 24 && !found; i++) {
    await page.mouse.move(b.x + b.width * (0.3 + (i % 6) * 0.08), b.y + b.height * (0.35 + Math.floor(i / 6) * 0.1));
    await page.waitForTimeout(60);
    found = (await tooltip.evaluate((el) => getComputedStyle(el).opacity)) === '1';
  }
  expect(found).toBe(true);
  expect(problems).toEqual([]);
});

test('3D scatter with 100k points: the GPU pick finds index 99,999', async ({ page }) => {
  const problems = collectProblems(page);
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.goto('/3d/bars?backend=webgl2');
  await expect(page.locator('.rgl-root3d').first()).toHaveAttribute('data-renderer', 'webgl2');
  // A chart of our own on the page's engine: 99,999 tiny points in a corner, point 99,999 large in the middle.
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .find((n) => /three-d\/src\/chart3d\.ts/.test(n))!;
    const m = (await import(/* @vite-ignore */ url)) as {
      Chart3D: { new (el: HTMLElement, o: unknown, engine: unknown): { ready(): Promise<void> }; fromElement(el: Element | null): unknown };
    };
    const engine = (m.Chart3D.fromElement(document.querySelector('.rgl-root3d')) as { engine: unknown }).engine;
    const host = document.createElement('div');
    host.id = 'p3d-big';
    Object.assign(host.style, { position: 'fixed', left: '0', top: '0', width: '600px', height: '500px', zIndex: '1000', background: '#fff' });
    document.body.append(host);
    const data = Array.from({ length: 100_000 }, () => ({ x: 0, y: 0, z: 0, size: 1 }));
    data[99_999] = { x: 5, y: 5, z: 5, size: 220, label: 'target-99999' } as (typeof data)[number];
    data.push({ x: 10, y: 10, z: 10, size: 1 });
    const c = new m.Chart3D(host, { type: 'scatter', animation: false, series: [{ label: 'big', data }] }, engine);
    await c.ready();
  });
  const big = page.locator('#p3d-big .rgl-root3d');
  const b = (await big.boundingBox())!;
  const tooltip = big.locator(':scope > div[style*="z-index: 5"]');
  let text = '';
  for (let i = 0; i < 10 && !text.includes('target-99999'); i++) {
    await page.mouse.move(b.x + b.width / 2 + (i % 3) * 4, b.y + b.height / 2 - 20 + i * 3);
    await page.waitForTimeout(80);
    text = (await tooltip.evaluate((el) => (getComputedStyle(el).opacity === '1' ? el.textContent : ''))) ?? '';
  }
  expect(text).toContain('target-99999');
  expect(problems).toEqual([]);
});
