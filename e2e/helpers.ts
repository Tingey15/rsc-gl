import type { Page } from '@playwright/test';

export const RENDERERS = ['webgl2', 'd3-svg', 'd3-canvas', 'webgpu'] as const;
export type Renderer = (typeof RENDERERS)[number];

/** True when the browser can create a WebGPU adapter (headless CI usually cannot). */
export async function hasWebGPU(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    if (!gpu) return false;
    try {
      return !!(await gpu.requestAdapter());
    } catch {
      return false;
    }
  });
}

export interface PageProblem {
  kind: 'console.error' | 'console.warn' | 'pageerror';
  path: string;
  text: string;
}

/** Collects console errors, warnings and uncaught exceptions, tagged with the page path they happened on. */
export function collectProblems(page: Page, opts: { warnings?: boolean } = {}): PageProblem[] {
  const problems: PageProblem[] = [];
  const path = () => {
    try {
      return new URL(page.url()).pathname;
    } catch {
      return page.url();
    }
  };
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push({ kind: 'console.error', path: path(), text: msg.text() });
    else if (opts.warnings && msg.type() === 'warning') problems.push({ kind: 'console.warn', path: path(), text: msg.text() });
  });
  page.on('pageerror', (err) => problems.push({ kind: 'pageerror', path: path(), text: err.stack ?? err.message }));
  return problems;
}
