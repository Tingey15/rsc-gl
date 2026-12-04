/**
 * A stand-in for the core `Chart` (no GPU / layout) that records what the React host asks of it.
 * Tests swap it in with `vi.mock('@rsc-gl/core', ...)`; it must not import the core package itself.
 */
import type { ChartPlugin } from '@rsc-gl/core';

type Opts = Record<string, unknown> & { series?: { type: string }[] };
type Listener = (payload: unknown) => void;

export class FakeChart {
  static instances: FakeChart[] = [];
  static reset(): void {
    FakeChart.instances = [];
  }

  readonly root: HTMLElement;
  readonly plotEl: HTMLElement;
  readonly tooltipEl: HTMLElement;
  /** Top-right strip some plugins (toolbar) put their controls in. */
  readonly controlStrip: HTMLElement;
  readonly defs = new Map<string, unknown>();
  readonly plugins: ChartPlugin[];
  readonly initialOptions: Opts;
  options: Opts;
  /** Calls in order: 'setOptions', 'quiet', 'registerSeries:<types>', 'addPlugin:<name>', 'refresh'. */
  readonly log: string[] = [];
  readonly setOptionsCalls: Opts[] = [];
  readonly quietCalls: Opts[] = [];
  destroyed = false;
  legendItems: unknown[] = [];
  hiddenSeries: string[] = [];
  resolvedSeries: unknown[] = [];
  private listeners = new Map<string, Set<Listener>>();

  constructor(container: HTMLElement, options: Opts, config: { series: { type: string }[]; plugins?: ChartPlugin[] }) {
    this.initialOptions = options;
    this.options = options;
    for (const d of config.series) this.defs.set(d.type, d);
    this.plugins = config.plugins ?? [];
    this.root = document.createElement('div');
    this.plotEl = document.createElement('div');
    this.tooltipEl = document.createElement('div');
    this.controlStrip = document.createElement('div');
    this.plotEl.appendChild(this.controlStrip);
    this.root.append(this.plotEl, this.tooltipEl);
    container.appendChild(this.root);
    for (const p of this.plugins) p.attach?.(this as never);
    FakeChart.instances.push(this);
  }

  on(event: string, cb: Listener): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(cb);
    return () => this.listeners.get(event)?.delete(cb);
  }
  emit(event: string, payload?: unknown): void {
    this.listeners.get(event)?.forEach((cb) => cb(payload));
  }
  setOptions(o: Opts): void {
    this.log.push('setOptions');
    this.setOptionsCalls.push(o);
    this.options = o;
  }
  updateOptionsQuietly(o: Opts): void {
    this.log.push('quiet');
    this.quietCalls.push(o);
    this.options = o;
  }
  getOptions(): Opts {
    return this.options;
  }
  registerSeries(defs: readonly { type: string }[]): boolean {
    this.log.push(`registerSeries:${defs.map((d) => d.type).join(',')}`);
    let added = false;
    for (const d of defs)
      if (!this.defs.has(d.type)) {
        this.defs.set(d.type, d);
        added = true;
      }
    return added;
  }
  addPlugin(p: ChartPlugin): void {
    if (this.plugins.some((x) => x.name === p.name)) return;
    this.log.push(`addPlugin:${p.name}`);
    this.plugins.push(p);
    p.attach?.(this as never);
  }
  removePlugin(name: string): boolean {
    const i = this.plugins.findIndex((x) => x.name === name);
    if (i < 0) return false;
    const [p] = this.plugins.splice(i, 1);
    p.destroy?.();
    this.log.push('refresh');
    return true;
  }
  refresh(): void {
    this.log.push('refresh');
  }
  invalidate(): void {}
  zoomableAxes(): unknown[] {
    return [];
  }
  anchorOf(): null {
    return null;
  }
  clientToPlot(): { x: number; y: number } {
    return { x: 0, y: 0 };
  }
  /** Series the current options draw that have no registered type. */
  unregisteredTypes(): string[] {
    return (this.options.series ?? []).map((s) => s.type).filter((t) => !this.defs.has(t));
  }
  destroy(): void {
    this.destroyed = true;
    for (const p of this.plugins) p.destroy?.();
    this.root.remove();
  }
}
