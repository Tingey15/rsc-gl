import type { EasingName } from '../animation/easing';

/**
 * Loading → chart hand-off.
 *
 * While a chart loads it draws a loader (a skeleton of itself, a multi-colored
 * spinner, an orbiting swarm, waves or an equalizer). When the data arrives, the
 * chart lays out its marks with the loader's morph source active. Each new mark
 * starts exactly where the loader drew it and travels to its place along a smooth
 * path: straight, or curved through a `via` state (a quadratic curve), which lets
 * every loader give every chart type its own motion (arcs straighten then stretch
 * into lines, beads sweep down onto the baseline, particles carry on their orbit).
 *
 * Series code needs no changes: marks consult the source where they pick their
 * enter states, and layout is synchronous, so the source is scoped to one pass.
 */
export type RGBA4 = [number, number, number, number];

export interface MorphBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MorphArcGeom {
  cx: number;
  cy: number;
  innerRadius: number;
  outerRadius: number;
  /** Radians, 0 at 12 o'clock, clockwise. */
  startAngle: number;
  endAngle: number;
}

export interface MorphPos {
  x: number;
  y: number;
  y0: number;
}

/** Where an instanced item comes from: a lane of the loader (usually its series) and its share of it. */
export interface MorphSlot {
  lane: number;
  t0: number;
  t1: number;
}

/** Start (and optional curve) of a mark: it travels from `from`, bending towards `via`, to its place. */
export interface MorphStart<T> {
  from: T;
  via?: T;
}

/** How a series' path (line, area, radar outline) travels. */
export interface MorphPathPlan {
  from: MorphPos[];
  via?: MorphPos[];
  /** Spread of vertex start times over the hand-off (0 = together). */
  stagger: number;
  /** Order vertices start in: along the path (head first), or scattered. */
  order: 'index' | 'scatter';
  easing: EasingName;
  /** Opacity the path starts at (the ink deepens to full). */
  alpha0: number;
}

export interface MorphSource {
  /** Easing and stagger of instanced marks (bars, points, slices, tiles…). */
  easing: EasingName;
  stagger: number;
  /** Hand-off order (0..1) of an item centered at `p`, or undefined for item order. */
  order(p: { x: number; y: number }): number | undefined;
  /** Lane and share for each item (one series per lane; a lone series spreads over all lanes). */
  slots(items: readonly { seriesIndex: number }[]): MorphSlot[];
  /** Start color of an item. */
  color(seriesIndex: number, slot: MorphSlot): RGBA4;
  /** Per-update context for rectangles (e.g. each bar column's extent), computed once. */
  rectContext?(items: readonly { seriesIndex: number; value: MorphBox }[]): unknown;
  rect(v: MorphBox, seriesIndex: number, slot: MorphSlot, context: unknown): MorphStart<MorphBox>;
  point(v: { x: number; y: number; size: number }, seriesIndex: number, slot: MorphSlot): MorphStart<{ x: number; y: number; size: number }>;
  arc(v: MorphArcGeom, seriesIndex: number, slot: MorphSlot): MorphStart<MorphArcGeom>;
  /** Start vertices of a mesh (flows, funnels, fills), same length as `triangles`. */
  mesh(triangles: Float32Array, seriesIndex: number, slot: MorphSlot): Float32Array;
  path(seriesIndex: number, target: readonly MorphPos[]): MorphPathPlan;
}

let current: MorphSource | null = null;

/** Runs `fn` with `source` as the morph source. */
export function withMorphSource<T>(source: MorphSource | null, fn: () => T): T {
  const prev = current;
  current = source;
  try {
    return fn();
  } finally {
    current = prev;
  }
}

/** The active morph source, if a chart is laying out its first data after loading. */
export const morphSource = (): MorphSource | null => current;

/** Deterministic scatter in 0..1. */
export const scatter01 = (a: number, b = 0) => {
  const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * Lanes for items. With `spread` (a chart of one series: its bars, slices or cells), the items are
 * shared out over all `lanes` in order; otherwise each item takes its series' lane (`laneOf`) at
 * its position among that series' items. Chrome items (series index < 0: group headers, bands)
 * take the whole of lane 0.
 */
export function laneSlots(items: readonly { seriesIndex: number }[], lanes: number, laneOf: (seriesIndex: number) => number, spread: boolean): MorphSlot[] {
  const n = items.length;
  const slots: MorphSlot[] = new Array(n);
  const counts = new Map<number, number>();
  let real = 0;
  for (const it of items) {
    if (it.seriesIndex < 0) continue;
    real++;
    counts.set(it.seriesIndex, (counts.get(it.seriesIndex) ?? 0) + 1);
  }
  const per = real / Math.max(1, lanes);
  const seen = new Map<number, number>();
  let j = 0;
  for (let i = 0; i < n; i++) {
    const si = items[i].seriesIndex;
    if (si < 0) {
      slots[i] = { lane: 0, t0: 0, t1: 1 };
      continue;
    }
    if (spread) {
      const lane = Math.min(lanes - 1, Math.floor((j * lanes) / real));
      const first = Math.ceil(lane * per - 1e-9);
      const m = Math.max(1, Math.ceil((lane + 1) * per - 1e-9) - first);
      slots[i] = { lane, t0: (j - first) / m, t1: (j - first + 1) / m };
      j++;
      continue;
    }
    const k = seen.get(si) ?? 0;
    seen.set(si, k + 1);
    const m = counts.get(si)!;
    slots[i] = { lane: laneOf(si), t0: k / m, t1: (k + 1) / m };
  }
  return slots;
}
