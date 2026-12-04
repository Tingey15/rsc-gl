import type { Chart } from '../chart/chart';
import type { ChartPlugin } from '../chart/plugin';
import { injectCss } from '../components/styles';
import { messagesOf } from '../i18n/messages';
import { resolveFocusPath } from '../series/hierarchy-focus';
import type { Datum, SeriesOptions } from '../types';
import type { TreemapNode } from '../types-extra';

export interface DrilldownBreadcrumbOptions {
  /** Text of the first crumb (the whole hierarchy). Default: the root node's name, or 'All'. */
  rootLabel?: string;
  /** Accessible name of the breadcrumb navigation. Default 'Drilldown path'. */
  label?: string;
}

export interface DrilldownOptions {
  /** Path to start at: node names from the root's children down. Default `[]` (the whole hierarchy). */
  path?: string[];
  /** Called after every drill (click, breadcrumb, keyboard or `drillTo`) with the new path. */
  onDrill?: (path: string[]) => void;
  /** The breadcrumb above the plot; false hides it. Default true. */
  breadcrumb?: boolean | DrilldownBreadcrumbOptions;
  /**
   * Controlled use (e.g. React state): called with the new path instead of the plugin updating the
   * chart's options; the host then passes it back as the series' `focus`.
   */
  setPath?: (path: string[]) => void;
  /** Series to drive (by id). Default: the first treemap or sunburst. */
  seriesId?: string;
}

/** The drilldown plugin, with its imperative API. */
export interface DrilldownPlugin extends ChartPlugin {
  /** Current path: node names from the root's children down (`[]` is the top). */
  readonly path: string[];
  /** Zooms to a node by path. Unknown names and leaves stop at the deepest group reached. */
  drillTo(path: readonly string[]): void;
  /** Goes up one level (no-op at the top). */
  up(): void;
}

const HIERARCHY = new Set(['treemap', 'sunburst']);
const BREADCRUMB_H = 30;

const DRILL_CSS = `
.rgl-drill{position:absolute;z-index:3;top:4px;left:8px;max-width:calc(100% - 16px);font:inherit;font-size:12px;line-height:1.2;color:var(--rgl-text)}
.rgl-drill ol{display:flex;flex-wrap:nowrap;align-items:center;gap:2px;margin:0;padding:0;list-style:none;overflow:hidden}
.rgl-drill li{display:flex;align-items:center;gap:2px;min-width:0}
.rgl-drill li+li::before{content:"/";content:"/" / "";opacity:.5;padding:0 2px}
.rgl-drill button{all:unset;box-sizing:border-box;cursor:pointer;padding:4px 7px;border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:16em;min-height:24px}
.rgl-drill button:hover{background:var(--rgl-hover)}
.rgl-drill button:focus-visible{outline:2px solid var(--rgl-focus);outline-offset:1px}
.rgl-drill button[aria-current]{font-weight:700;cursor:default}
.rgl-drill button[aria-current]:hover{background:none}
@media (forced-colors: active){.rgl-drill button:focus-visible{outline-color:Highlight}.rgl-drill button[aria-current]{text-decoration:underline}}`;

const sameAs = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Rows of a series (its own `data` when they are objects, else the chart's). */
function rowsOf(so: SeriesOptions, chartData: unknown): Datum[] {
  const d = so.data as unknown[] | undefined;
  if (d && d.length && typeof d[0] === 'object' && d[0] !== null) return d as Datum[];
  return (chartData as Datum[] | undefined) ?? [];
}

/**
 * Drilldown for treemaps and sunbursts: clicking a node zooms into it (a leaf zooms into its group;
 * the sunburst's center goes back up), the tiles or arcs morph with the chart's transitions, and a
 * breadcrumb above the plot leads back up. The breadcrumb is a `nav` of buttons with the current
 * level marked `aria-current`; Backspace or Escape on the chart goes up a level, and Enter on a
 * keyboard-focused node drills into it. Each change is announced to screen readers.
 *
 * The path lives in the series option `focus`, so it can also be set directly (or controlled with
 * `setPath`); `drillTo(path)` and `onDrill(path)` are the imperative API and the event.
 */
export function drilldownPlugin(options: DrilldownOptions = {}): DrilldownPlugin {
  let chart: Chart | null = null;
  let path: string[] = [...(options.path ?? [])];
  let nav: HTMLElement | null = null;
  let list: HTMLOListElement | null = null;
  let down: { x: number; y: number } | null = null;
  let highlighted: { seriesId: string; dataIndex?: number } | null = null;
  const offs: (() => void)[] = [];
  const crumb = options.breadcrumb === false ? null : typeof options.breadcrumb === 'object' ? options.breadcrumb : {};

  /** The driven series' options and index in `ChartOptions.series`. */
  const target = (c: Chart): { so: SeriesOptions & { focus?: string[]; root?: TreemapNode }; index: number } | null => {
    const all = c.getOptions().series;
    const index = all.findIndex((s) => HIERARCHY.has(s.type) && (options.seriesId === undefined || s.id === options.seriesId));
    return index < 0 ? null : { so: all[index] as SeriesOptions & { focus?: string[]; root?: TreemapNode }, index };
  };
  const rootOf = (c: Chart, so: SeriesOptions & { root?: TreemapNode }): TreemapNode => so.root ?? { name: 'root', children: rowsOf(so, c.getOptions().data) as TreemapNode[] };
  /** Deepest node along `p` (the valid prefix of a path). */
  const valid = (p: readonly string[]): string[] => {
    const t = chart && target(chart);
    return t ? resolveFocusPath(rootOf(chart!, t.so), p) : [...p];
  };
  /** The node `names` points at, in plain data. */
  const nodeAt = (names: readonly string[]): TreemapNode | undefined => {
    const t = chart && target(chart);
    let n: TreemapNode | undefined = t ? rootOf(chart!, t.so) : undefined;
    for (const name of names) n = n?.children?.find((c) => c.name === name);
    return n;
  };

  const render = () => {
    if (!nav || !list || !chart) return;
    const t = target(chart);
    const m = messagesOf(chart);
    const rootLabel = crumb?.rootLabel ?? (t?.so.root?.name && t.so.root.name !== 'root' ? t.so.root.name : m.drillRoot);
    nav.setAttribute('aria-label', crumb?.label ?? m.drillPath);
    const hadFocus = nav.contains(nav.ownerDocument.activeElement);
    list.textContent = '';
    const labels = [rootLabel, ...path];
    labels.forEach((label, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = label;
      const to = path.slice(0, i);
      if (i === labels.length - 1) b.setAttribute('aria-current', 'location');
      else b.setAttribute('aria-label', i === 0 ? m.drillTopLevel(label) : label);
      b.addEventListener('click', () => drillTo(to));
      li.appendChild(b);
      list!.appendChild(li);
    });
    // A crumb the user pressed may be gone: keep keyboard focus in the breadcrumb, on the current level.
    if (hadFocus) (list.lastElementChild?.firstElementChild as HTMLElement | null)?.focus();
  };

  const announce = () => {
    if (!chart) return;
    chart.announce(messagesOf(chart).drillShowing([...path]));
  };

  function drillTo(next: readonly string[]): void {
    const p = valid(next);
    if (sameAs(p, path)) return;
    path = p;
    const c = chart;
    if (c) {
      // Item indices change with the level: a hover highlight from before would point at another node.
      highlighted = null;
      c.highlight(null);
      if (options.setPath) options.setPath([...p]);
      else {
        const t = target(c);
        if (t) {
          const o = c.getOptions();
          c.setOptions({ ...o, series: o.series.map((s, i) => (i === t.index ? ({ ...s, focus: [...p] } as SeriesOptions) : s)) });
        }
      }
      render();
      announce();
      c.root.dispatchEvent(new CustomEvent('rgl-drill', { detail: { path: [...p] } }));
    }
    options.onDrill?.([...p]);
  }

  const up = () => {
    if (path.length) drillTo(path.slice(0, -1));
  };

  /** Click (or Enter) on a node: zoom into it, a leaf into its group; the focused node itself goes up. */
  const drillToward = (names: readonly string[]) => {
    if (sameAs(names, path)) return up();
    const n = nodeAt(names);
    const to = n?.children?.length ? names : names.slice(0, -1);
    if (to.length > path.length || !sameAs(to, path.slice(0, to.length))) drillTo(to);
  };

  /** Node path of an item of the driven series. */
  const namesOf = (seriesId: string, dataIndex: number | undefined): string[] | null => {
    if (!chart || dataIndex === undefined) return null;
    const t = target(chart);
    const s = chart.resolvedSeries.find((x) => x.id === seriesId);
    if (!s || !t || s.markIndex !== t.index) return null;
    const names = s.points.find((p) => p.index === dataIndex)?.datum?.__path;
    return Array.isArray(names) ? (names as string[]) : null;
  };

  const onClick = (e: MouseEvent) => {
    const c = chart;
    if (!c) return;
    const start = down;
    down = null;
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return;
    const p = c.clientToPlot(e.clientX, e.clientY);
    const hit = c.hitTestAt(p.x, p.y);
    if (!hit || hit.distance >= 30) return;
    const names = namesOf(hit.series.id, hit.dataIndex);
    if (names) drillToward(names);
  };

  return {
    name: 'drilldown',
    get path() {
      return [...path];
    },
    drillTo,
    up,
    attach(c) {
      chart = c;
      if (crumb) {
        injectCss(c.root, 'drilldown', DRILL_CSS, c.getOptions().nonce);
        nav = document.createElement('nav');
        nav.className = 'rgl-drill';
        nav.setAttribute('aria-label', crumb.label ?? messagesOf(c).drillPath);
        list = document.createElement('ol');
        nav.appendChild(list);
        // The breadcrumb is not part of the plot: its pointer and key events stay here.
        for (const t of ['pointerdown', 'pointermove', 'pointerup', 'click', 'wheel', 'dblclick'] as const) nav.addEventListener(t, (e) => e.stopPropagation());
        nav.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if ((e.key === 'Backspace' || e.key === 'Escape') && path.length) {
            e.preventDefault();
            up();
          }
        });
        c.plotEl.appendChild(nav);
      }
      c.plotEl.addEventListener('click', onClick);
      offs.push(() => c.plotEl.removeEventListener('click', onClick));
      offs.push(c.on('highlight', (id: { seriesId: string; dataIndex?: number } | null) => (highlighted = id)));
      // Start path: validated against the data, then applied as the series' focus.
      const t = target(c);
      const start = valid(path);
      path = start;
      if (t && !options.setPath && !sameAs(start, t.so.focus ?? [])) {
        const o = c.getOptions();
        c.setOptions({ ...o, series: o.series.map((s, i) => (i === t.index ? ({ ...s, focus: start } as SeriesOptions) : s)) });
      }
      render();
    },
    layout(c, ctx) {
      // The series' `focus` is the source of truth: follow it when the host changes it (React state, setOptions).
      const t = target(c);
      if (t) {
        const p = resolveFocusPath(rootOf(c, t.so), t.so.focus);
        if (!sameAs(p, path)) {
          path = p;
          render();
        }
      }
      if (nav) {
        // Plot coordinates are physical (left / top), in right-to-left containers too.
        nav.style.top = `${Math.max(2, ctx.plot.y - BREADCRUMB_H + 2)}px`;
        nav.style.left = `${Math.max(4, ctx.plot.x)}px`;
      }
    },
    reserveTop: () => (crumb ? BREADCRUMB_H : 0),
    onPointerDown(e) {
      down = { x: e.clientX, y: e.clientY };
    },
    onKeyDown(e) {
      if ((e.key === 'Backspace' || e.key === 'Escape') && path.length) {
        e.preventDefault();
        up();
        return true;
      }
      if (e.key === 'Enter' && highlighted) {
        const names = namesOf(highlighted.seriesId, highlighted.dataIndex);
        if (!names) return false;
        const before = path;
        drillToward(names);
        if (before !== path) {
          e.preventDefault();
          return true;
        }
      }
      return false;
    },
    destroy() {
      for (const off of offs.splice(0)) off();
      nav?.remove();
      nav = list = null;
      chart = null;
    },
  };
}
