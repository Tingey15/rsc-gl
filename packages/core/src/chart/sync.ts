import { isOrdinal, isTimeScale, type DomainValue, type ScaleType } from '../scales/scales';
import type { Datum } from '../types';
import type { Chart } from './chart';

/**
 * Linked charts: charts with the same `syncId` share hover (crosshair and tooltip), zoom and brush selections
 * through a group. Groups are created when the first chart joins and dropped when the last one leaves (charts
 * leave on `destroy`, or when their `syncId` changes), so a group never keeps a chart alive.
 */

/** How values on a shared x axis compare: dates and times, plain numbers, or category names. */
export type SyncValueKind = 'time' | 'number' | 'category';

/** What the chart under the pointer (or with keyboard focus) points at. */
export interface SyncHover {
  /** Value on the chart's category / x axis under the pointer (absent off the plot or on charts without axes). */
  x?: DomainValue;
  /** How `x` compares with other axes. */
  kind?: SyncValueKind;
  /** The hovered item, when there is one. */
  item?: { seriesId: string; dataIndex: number; id?: string | number; label?: string };
}

/** A visible window of the shared x axis, as values (null: not zoomed). */
export interface SyncZoom {
  from: DomainValue;
  to: DomainValue;
  kind: SyncValueKind;
}

/** A brushed range, shared by every chart of a group. */
export interface LinkedSelection {
  /** Selected range on the chart's x (category) axis. */
  x: [DomainValue, DomainValue];
  /** Selected y range, for rectangle selections. */
  y?: [DomainValue, DomainValue];
  /** How `x` compares with other axes. */
  kind: SyncValueKind;
  /** Items the brush covers in the chart that drew it. */
  items: { seriesId: string; dataIndex: number; datum?: Datum; x?: DomainValue; y?: number | null }[];
  /** True while the brush is being dragged. */
  active: boolean;
}

/** One entry of a group's selection store. */
export interface LinkedSelectionEntry {
  chart: Chart;
  selection: LinkedSelection;
}

/** What a chart does when its group shares something (implemented by `Chart`). */
export interface SyncMember {
  receiveSyncHover(hover: SyncHover | null): void;
  receiveSyncZoom(zoom: SyncZoom | null, animate: boolean): void;
  receiveSyncSelection(): void;
  /** Drops the chart's own brush (its marquee) without telling the group. */
  dropOwnSelection(): void;
}

type SelectionListener = (selections: LinkedSelectionEntry[], source: Chart | null) => void;

/** Charts that share hover, zoom and brush selections (see the `syncId` chart option). */
export class SyncGroup {
  /**
   * 'single' (default): one brush per group; a new brush in one chart drops the brushes of the others.
   * 'multiple': every chart keeps its own brush (crossfilter-style filtering), and the store holds them all.
   */
  selectionMode: 'single' | 'multiple' = 'single';
  private readonly members = new Set<Chart>();
  private readonly store = new Map<Chart, LinkedSelection>();
  private readonly listeners = new Set<SelectionListener>();

  constructor(readonly id: string) {}

  /** Charts in the group, in the order they joined. */
  get charts(): Chart[] {
    return [...this.members];
  }

  /** Every chart's current brush. */
  get selections(): LinkedSelectionEntry[] {
    return [...this.store].map(([chart, selection]) => ({ chart, selection }));
  }

  /** The most recent brush in the group, or null. */
  get selection(): LinkedSelection | null {
    let last: LinkedSelection | null = null;
    for (const s of this.store.values()) last = s;
    return last;
  }

  /** @internal A chart joins (on creation, or when its `syncId` changes). */
  join(chart: Chart): void {
    this.members.add(chart);
  }

  /** @internal A chart leaves (on destroy, or when its `syncId` changes). Drops the group once it is empty and unwatched. */
  leave(chart: Chart): void {
    this.members.delete(chart);
    if (this.store.delete(chart)) this.changed(null);
    this.prune();
  }

  /** @internal Hover moved in `source`. */
  hover(source: Chart, hover: SyncHover | null): void {
    for (const m of this.members) if (m !== source) member(m).receiveSyncHover(hover);
  }

  /** @internal `source` zoomed its x axis. */
  zoom(source: Chart, zoom: SyncZoom | null, animate: boolean): void {
    for (const m of this.members) if (m !== source) member(m).receiveSyncZoom(zoom, animate);
  }

  /** @internal `source` drew, moved or cleared its brush. */
  select(source: Chart, selection: LinkedSelection | null): void {
    if (selection) {
      if (this.selectionMode === 'single') {
        for (const other of this.store.keys()) {
          if (other === source) continue;
          this.store.delete(other);
          member(other).dropOwnSelection();
        }
      }
      this.store.set(source, selection);
    } else if (!this.store.delete(source)) return;
    this.changed(source);
  }

  /** Clears every brush in the group (each chart's marquee too). */
  clearSelection(): void {
    // Each chart's marquee reports its own clear (removing its entry); entries without a marquee go here.
    for (const c of this.members) c.clearMarquee();
    if (!this.store.size) return;
    this.store.clear();
    this.changed(null);
  }

  /** Calls `listener` whenever a brush in the group changes. Returns a function that stops listening. */
  onSelectionChange(listener: SelectionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      this.prune();
    };
  }

  private changed(source: Chart | null): void {
    for (const m of this.members) if (m !== source) member(m).receiveSyncSelection();
    const list = this.selections;
    for (const l of this.listeners) l(list, source);
  }

  private prune(): void {
    if (!this.members.size && !this.listeners.size && groups.get(this.id) === this) groups.delete(this.id);
  }
}

const member = (c: Chart) => c as unknown as SyncMember;

const groups = new Map<string, SyncGroup>();

/** The group of charts with this `syncId` (created on first use; dropped again once no chart or listener uses it). */
export function getSyncGroup(id: string): SyncGroup {
  let g = groups.get(id);
  if (!g) groups.set(id, (g = new SyncGroup(id)));
  return g;
}

/** The group with this id if a chart (or a listener) uses it, without creating one. */
export function findSyncGroup(id: string): SyncGroup | undefined {
  return groups.get(id);
}

/** @internal Ids of the groups that exist (tests). */
export function syncGroupIds(): string[] {
  return [...groups.keys()];
}

/* ---------------------------------------------------------------- value matching */

const ISO_DATE = /^\d{4}-\d{2}(-\d{2})?([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** A value as a number: dates as epoch milliseconds, ISO date strings parsed, other text NaN. */
export function syncNumber(v: DomainValue | undefined): number {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const t = v.trim();
    // Category axes keep date categories as their epoch-millisecond text.
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    if (ISO_DATE.test(t)) return Date.parse(t);
  }
  return NaN;
}

/**
 * How a value on an axis of `scaleType` compares across charts. `dates`: the category axis was given dates
 * (they become epoch-millisecond text in its domain).
 */
export function syncKind(v: DomainValue | undefined, scaleType: ScaleType, dates = false): SyncValueKind {
  if (!isOrdinal(scaleType)) return isTimeScale(scaleType) ? 'time' : 'number';
  if (dates || v instanceof Date || (typeof v === 'string' && ISO_DATE.test(v.trim()))) return 'time';
  return typeof v === 'number' ? 'number' : 'category';
}

/** True when `a` (from another chart, of `kind`) names the same category as `b`. */
export function sameSyncValue(a: DomainValue, kind: SyncValueKind, b: DomainValue): boolean {
  if (kind !== 'category') {
    const x = syncNumber(a);
    const y = syncNumber(b);
    if (Number.isFinite(x) && Number.isFinite(y)) return x === y;
  }
  return String(a) === String(b);
}

/** True when a continuous axis of `scaleType` can show values of `kind`. */
export function continuousAccepts(scaleType: ScaleType, kind: SyncValueKind | undefined): boolean {
  if (!kind || kind === 'category') return false;
  return (kind === 'time') === isTimeScale(scaleType);
}

/**
 * Indexes of the first and last category of `categories` inside a range of values from another chart: exact
 * matches for category names, a value range for numbers and dates. Null when none falls inside.
 */
export function categoryRange(categories: readonly DomainValue[], from: DomainValue, to: DomainValue, kind: SyncValueKind): [number, number] | null {
  if (kind === 'category') {
    const i0 = categories.findIndex((c) => sameSyncValue(from, kind, c));
    const i1 = categories.findIndex((c) => sameSyncValue(to, kind, c));
    return i0 < 0 || i1 < 0 ? null : [Math.min(i0, i1), Math.max(i0, i1)];
  }
  const a = Math.min(syncNumber(from), syncNumber(to));
  const b = Math.max(syncNumber(from), syncNumber(to));
  let i0 = -1;
  let i1 = -1;
  categories.forEach((c, i) => {
    const v = syncNumber(c);
    if (v >= a && v <= b) {
      if (i0 < 0) i0 = i;
      i1 = i;
    }
  });
  return i0 < 0 ? null : [i0, i1];
}

/**
 * Index of the category nearest to `target` among numeric (or date) categories, when it lies within half the
 * gap to the neighbouring category; -1 otherwise.
 */
export function nearestCategory(categories: readonly DomainValue[], target: number): number {
  if (!Number.isFinite(target)) return -1;
  let best = -1;
  let bestD = Infinity;
  const values = categories.map((c) => syncNumber(c));
  values.forEach((v, i) => {
    const d = Math.abs(v - target);
    if (Number.isFinite(d) && d < bestD) {
      bestD = d;
      best = i;
    }
  });
  if (best < 0) return -1;
  const v = values[best];
  const gaps = [values[best - 1], values[best + 1]].filter((n) => n !== undefined && Number.isFinite(n)).map((n) => Math.abs(n - v));
  // A single category accepts any value; otherwise half the gap to the neighbour on that side.
  if (!gaps.length) return best;
  const side = target < v ? values[best - 1] : values[best + 1];
  const gap = side !== undefined && Number.isFinite(side) ? Math.abs(side - v) : Math.min(...gaps);
  return bestD <= gap / 2 ? best : -1;
}
