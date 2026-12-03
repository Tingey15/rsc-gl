import { laneSlots, scatter01, type MorphBox, type MorphPathPlan, type MorphPos, type MorphSlot, type MorphSource, type RGBA4 } from '../marks/morph-source';
import type { Rect } from '../series/types';
import { rgbaToCss as rgbaCss } from '../theme/colors';

/**
 * Loaders drawn while a chart loads. Each is also a morph source: when the data arrives,
 * every mark starts exactly where the loader drew it and travels a smooth path to its place.
 *
 * - `skeleton` (default): a faint, shimmering ghost of the chart itself. Bars rise or fall
 *   from their ghosts, lines glide from ghost curves, slices turn from equal segments into
 *   their shares, tiles and cells grow out from their centers.
 * - `spinner`: colored arcs, one per series, turning together. Each arc straightens into a
 *   level stroke and stretches into its line; bars peel off as beads, sweep down onto the
 *   baseline and rise; points fan out; arcs become slices.
 * - `orbit`: comets circling the center. A series' line unfurls from its comet's trail as the
 *   comet carries on along its orbit; bars and points leave along curves that continue it.
 * - `wave`: one flowing wave per series. Lines settle out of their wave head first; bars
 *   drop out of the wave as it washes across.
 */
export type LoaderStyle = 'skeleton' | 'spinner' | 'orbit' | 'wave';

export interface LoaderSeries {
  index: number;
  type: string;
  /** The series' `layout` option, where the ghost depends on it (waffle arcs). */
  layout?: string;
  css: string;
  rgba: RGBA4;
}

export interface LoaderInput {
  style: LoaderStyle;
  plot: Rect;
  /** ms since loading started. */
  t: number;
  dark: boolean;
  /** Visible series (types and colors). */
  series: LoaderSeries[];
  /** Colors the spinner, orbit and wave draw with: one per series, or palette colors for a lone series of many items. */
  lanes: { css: string; rgba: RGBA4 }[];
  laneOf(seriesIndex: number): number;
  horizontal: boolean;
  /** Category slots of the bar axis, when known (ghost bars stand in them). */
  bands?: { pos: number; size: number }[];
}

export interface LoaderFrame {
  draw(g: CanvasRenderingContext2D, alpha: number): void;
  /** The morph source for this frame; `base` is the value baseline in px (zero line). */
  source(base: number): MorphSource;
}

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const BAR_TYPES = new Set(['bar', 'histogram']);
const LINE_TYPES = new Set(['line', 'area']);
const RADIAL_TYPES = new Set(['pie', 'sunburst', 'radialBar', 'radar', 'chord', 'radialLine', 'gauge']);
const PER_ITEM = new Set([
  'pie',
  'sunburst',
  'treemap',
  'heatmap',
  'histogram2d',
  'funnel',
  'sankey',
  'chord',
  'venn',
  'map',
  'radialBar',
  'waterfall',
  'candlestick',
  'bullet',
  'waffle',
]);
const ALWAYS_PER_ITEM = new Set(['heatmap', 'treemap', 'histogram2d', 'sankey', 'chord', 'map', 'venn', 'waffle']);

/** A 10 × 10 waffle grid fitted into the plot: the skeleton's ghost cells (a default grid sits right where the real cells will). */
function waffleGhost(plot: Rect): { x: number; y: number; size: number; gap: number } {
  const pitch = Math.min(plot.width, plot.height) / 10;
  const gap = pitch < 4 ? 0 : clamp(pitch * 0.12, 0.5, 4);
  const size = Math.max(0.5, Math.min((plot.width - gap * 9) / 10, (plot.height - gap * 9) / 10));
  const w = size * 10 + gap * 9;
  return { x: plot.x + (plot.width - w) / 2, y: plot.y + (plot.height - w) / 2, size, gap };
}
const profile = (u: number) => clamp(0.42 + 0.22 * Math.sin(u * 7.3 + 1.1) + 0.16 * Math.sin(u * 15.7 + 0.4) + 0.08 * Math.sin(u * 31 + 2), 0.12, 0.95);
const shrink = (v: MorphBox, k: number): MorphBox => ({
  x: v.x + (v.width * (1 - k)) / 2,
  y: v.y + (v.height * (1 - k)) / 2,
  width: v.width * k,
  height: v.height * k,
});

/** Bar columns: the outer edge of each stack (per bar position), so a whole stack moves as one. */
function columns(
  items: readonly { seriesIndex: number; value: MorphBox }[],
  grows: (si: number) => boolean,
  horizontal: boolean,
  base: number,
): Map<number, number> {
  const ends = new Map<number, number>();
  for (const it of items) {
    if (!grows(it.seriesIndex)) continue;
    const v = it.value;
    if (horizontal) {
      const key = Math.round(v.y + v.height / 2);
      if (v.x >= base - 0.5) ends.set(key, Math.max(ends.get(key) ?? -Infinity, v.x + v.width));
    } else {
      const key = Math.round(v.x + v.width / 2);
      if (v.y + v.height <= base + 0.5) ends.set(key, Math.min(ends.get(key) ?? Infinity, v.y));
    }
  }
  return ends;
}

/** A bar (or stack segment) scaled toward the baseline so its column has `len` px. */
function scaledBar(v: MorphBox, len: number, ends: Map<number, number>, horizontal: boolean, base: number): MorphBox {
  if (horizontal) {
    if (v.x < base - 0.5) return { ...v, x: base, width: 0 };
    const end = ends.get(Math.round(v.y + v.height / 2)) ?? v.x + v.width;
    const k = len / Math.max(1, end - base);
    return { ...v, x: base + (v.x - base) * k, width: v.width * k };
  }
  if (v.y + v.height > base + 0.5) return { ...v, y: base, height: 0 };
  const top = ends.get(Math.round(v.x + v.width / 2)) ?? v.y;
  const k = len / Math.max(1, base - top);
  return { ...v, y: base - (base - v.y) * k, height: v.height * k };
}

export function loaderFrame(input: LoaderInput): LoaderFrame {
  if (input.style === 'spinner') return spinner(input);
  if (input.style === 'orbit') return orbit(input);
  if (input.style === 'wave') return wave(input);
  return skeleton(input);
}

/* ================================================================== skeleton */

function skeleton(inp: LoaderInput): LoaderFrame {
  const { plot, t, dark, series, horizontal } = inp;
  const has = (set: Set<string>) => series.some((s) => set.has(s.type));
  const kind = has(BAR_TYPES)
    ? 'bars'
    : has(LINE_TYPES)
      ? 'lines'
      : series.some((s) => s.type === 'scatter')
        ? 'points'
        : has(RADIAL_TYPES)
          ? 'radial'
          : series.some((s) => s.type === 'waffle')
            ? 'waffle'
            : 'tiles';
  const tintA = dark ? 0.3 : 0.2;
  const neutral: RGBA4 = dark ? [1, 1, 1, 0.09] : [0, 0, 0, 0.07];
  const bySeries = new Map(series.map((s) => [s.index, s]));
  const tint = (s?: LoaderSeries): RGBA4 => (s ? [s.rgba[0], s.rgba[1], s.rgba[2], tintA] : neutral);
  const perItem = (si: number) => {
    const s = bySeries.get(si);
    return !s || ALWAYS_PER_ITEM.has(s.type) || (PER_ITEM.has(s.type) && series.length === 1);
  };
  const lineSeries = series.filter((s) => LINE_TYPES.has(s.type));
  const span = horizontal ? plot.height : plot.width;
  const along = horizontal ? plot.width : plot.height;
  const barLen = (pos: number) =>
    along * 0.82 * profile(clamp((pos - (horizontal ? plot.y : plot.x)) / span, 0, 1)) * (1 + 0.05 * Math.sin(t / 650 + pos * 0.05));
  const lanesN = Math.max(1, lineSeries.length || 2);
  const laneOfLine = (si: number) =>
    Math.max(
      0,
      lineSeries.findIndex((s) => s.index === si),
    );
  const curveY = (lane: number, x: number) => {
    const u = (x - plot.x) / Math.max(1, plot.width);
    const mid = plot.y + plot.height * (lanesN === 1 ? 0.5 : 0.3 + (0.4 * lane) / (lanesN - 1));
    return mid + plot.height * 0.1 * Math.sin(TAU * (u * 0.85 + lane * 0.23) + t / 2600 + lane) * (0.75 + 0.25 * Math.sin(TAU * u * 1.7 + lane));
  };
  const cx = plot.x + plot.width / 2;
  const cy = plot.y + plot.height / 2;
  const ringR = Math.min(plot.width, plot.height) * 0.41;

  const shapes = (g: CanvasRenderingContext2D, fill: (c: string, stroke?: boolean) => void) => {
    if (kind === 'bars') {
      const K = Math.round(clamp(span / 28, 6, 24));
      const slot = span / K;
      const slots =
        inp.bands ??
        Array.from({ length: K }, (_, i) => ({
          pos: (horizontal ? plot.y : plot.x) + slot * (i + 0.5),
          size: slot * 0.62,
        }));
      const base = horizontal ? plot.x : plot.y + plot.height;
      const color = rgbaCss(tint(series.find((s) => BAR_TYPES.has(s.type))));
      for (const { pos, size } of slots) {
        const len = barLen(pos);
        g.beginPath();
        if (horizontal) g.roundRect(base, pos - size / 2, len, size, [0, 3, 3, 0]);
        else g.roundRect(pos - size / 2, base - len, size, len, [3, 3, 0, 0]);
        fill(color);
      }
    }
    if (kind === 'lines' || (kind === 'bars' && lineSeries.length))
      for (let k = 0; k < lanesN; k++) {
        const s = lineSeries[k];
        const color = rgbaCss(tint(s ?? series[0]));
        if (s?.type === 'area') {
          g.beginPath();
          g.moveTo(plot.x, plot.y + plot.height);
          for (let x = plot.x; x <= plot.x + plot.width; x += 4) g.lineTo(x, curveY(k, x));
          g.lineTo(plot.x + plot.width, plot.y + plot.height);
          g.closePath();
          fill(color);
        }
        g.beginPath();
        for (let x = plot.x; x <= plot.x + plot.width; x += 4) (x === plot.x ? g.moveTo : g.lineTo).call(g, x, curveY(k, x));
        g.lineWidth = 2.5;
        g.lineCap = 'round';
        fill(color, true);
      }
    if (kind === 'points') {
      const color = rgbaCss(tint(series[0]));
      for (let i = 0; i < 42; i++) {
        g.beginPath();
        g.arc(plot.x + plot.width * (0.06 + 0.88 * scatter01(i, 1)), plot.y + plot.height * (0.1 + 0.8 * scatter01(i, 2)), 4, 0, TAU);
        fill(color);
      }
    }
    if (kind === 'radial') {
      g.beginPath();
      g.arc(cx, cy, ringR, 0, TAU);
      g.arc(cx, cy, ringR * 0.66, 0, TAU, true);
      fill(rgbaCss(neutral));
    }
    if (kind === 'waffle' && series.some((s) => s.type === 'waffle' && s.layout === 'arc')) {
      // A ghost half ring of dots where the arc's cells will sit.
      const R = Math.min(plot.width / 2, plot.height) * 0.94;
      const acx = plot.x + plot.width / 2;
      const acy = plot.y + (plot.height + R) / 2;
      const rows = 5;
      const dr = (R * 0.6) / rows;
      for (let i = 0; i < rows; i++) {
        const r = R * 0.4 + (i + 0.5) * dr;
        const m = Math.max(2, Math.round((Math.PI * r) / dr));
        for (let j = 0; j < m; j++) {
          const a = Math.PI - (j / (m - 1)) * Math.PI;
          g.beginPath();
          g.arc(acx + r * Math.cos(a), acy - r * Math.sin(a), dr * 0.42, 0, TAU);
          fill(rgbaCss(neutral));
        }
      }
    } else if (kind === 'waffle') {
      const w = waffleGhost(plot);
      for (let r = 0; r < 10; r++)
        for (let c = 0; c < 10; c++) {
          g.beginPath();
          g.roundRect(w.x + c * (w.size + w.gap), w.y + r * (w.size + w.gap), w.size, w.size, w.size * 0.2);
          fill(rgbaCss(neutral));
        }
    }
    if (kind === 'tiles') {
      const cols = Math.round(clamp(plot.width / 60, 4, 10));
      const rows = Math.round(clamp(plot.height / 48, 3, 7));
      const tw = (plot.width - 4 * (cols - 1)) / cols;
      const th = (plot.height - 4 * (rows - 1)) / rows;
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          g.beginPath();
          g.roundRect(plot.x + c * (tw + 4), plot.y + r * (th + 4), tw, th, 4);
          fill(rgbaCss(neutral));
        }
    }
  };
  const sweep = ((t % 1700) / 1700) * 1.6 - 0.3;

  return {
    draw(g, alpha) {
      g.save();
      g.globalAlpha = alpha;
      shapes(g, (c, stroke) => {
        if (stroke) {
          g.strokeStyle = c;
          g.stroke();
        } else {
          g.fillStyle = c;
          g.fill();
        }
      });
      const grad = g.createLinearGradient(plot.x, 0, plot.x + plot.width, 0);
      const clear = 'rgba(255,255,255,0)';
      grad.addColorStop(0, clear);
      grad.addColorStop(clamp(sweep - 0.15, 0, 1), clear);
      grad.addColorStop(clamp(sweep, 0, 1), dark ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.55)');
      grad.addColorStop(clamp(sweep + 0.15, 0, 1), clear);
      grad.addColorStop(1, clear);
      shapes(g, (_c, stroke) => {
        if (stroke) {
          g.strokeStyle = grad;
          g.stroke();
        } else {
          g.fillStyle = grad;
          g.fill();
        }
      });
      g.restore();
    },
    source(base) {
      const grows = (si: number) => BAR_TYPES.has(bySeries.get(si)?.type ?? '');
      const onLine = (si: number) => LINE_TYPES.has(bySeries.get(si)?.type ?? '');
      return {
        easing: 'cubicInOut',
        stagger: 0.35,
        order: (p) =>
          kind === 'radial'
            ? ((Math.atan2(p.x - cx, -(p.y - cy)) + TAU) % TAU) / TAU
            : clamp(((horizontal ? p.y - plot.y : p.x - plot.x) / span) * 0.8 + ((horizontal ? p.x - plot.x : p.y - plot.y) / along) * 0.2, 0, 1),
        slots: (items) => laneSlots(items, 1, () => 0, series.length <= 1),
        color: (si) => (perItem(si) ? neutral : tint(bySeries.get(si))),
        rectContext: (items) => columns(items, grows, horizontal, base),
        // Bars: the column starts at the ghost bar's height here and rises or falls. Waffle cells fill in
        // from their ghost cells; other tiles and cells grow out from their centers.
        rect: (v, si, _slot, ctx) => ({
          from: grows(si)
            ? scaledBar(v, barLen(horizontal ? v.y + v.height / 2 : v.x + v.width / 2), ctx as Map<number, number>, horizontal, base)
            : shrink(v, kind === 'waffle' ? 0.7 : 0.2),
        }),
        // Line markers ride their ghost curve; other points rise into place.
        point: (v, si) => ({
          from: onLine(si) ? { x: v.x, y: curveY(laneOfLine(si), v.x), size: v.size * 0.4 } : { x: v.x, y: v.y + 14, size: 0 },
        }),
        // Slices start as equal segments of the ghost ring and turn into their shares.
        arc: (v, _si, slot) => {
          const mid = (v.innerRadius + v.outerRadius) / 2;
          return {
            from: {
              ...v,
              startAngle: slot.t0 * TAU,
              endAngle: slot.t1 * TAU,
              innerRadius: Math.max(v.innerRadius, mid - 6),
              outerRadius: mid + 6,
            },
          };
        },
        // Flows and funnels unfold from their center line.
        mesh: (tri) => {
          let my = 0;
          for (let i = 1; i < tri.length; i += 2) my += tri[i];
          my /= tri.length / 2 || 1;
          const out = new Float32Array(tri.length);
          for (let i = 0; i < tri.length; i += 2) {
            out[i] = tri[i];
            out[i + 1] = my + (tri[i + 1] - my) * 0.08;
          }
          return out;
        },
        path: (si, pts) =>
          onLine(si)
            ? {
                from: pts.map((p) => ({
                  x: p.x,
                  y: curveY(laneOfLine(si), p.x),
                  y0: base,
                })),
                stagger: 0.3,
                order: 'index',
                easing: 'cubicInOut',
                alpha0: tintA,
              }
            : {
                from: pts.map((p) => ({
                  x: cx + (p.x - cx) * 0.55,
                  y: cy + (p.y - cy) * 0.55,
                  y0: cy + (p.y0 - cy) * 0.55,
                })),
                stagger: 0,
                order: 'index',
                easing: 'cubicInOut',
                alpha0: 0.4,
              },
      };
    },
  };
}

/* ================================================================== spinner */

function spinner(inp: LoaderInput): LoaderFrame {
  const { plot, t, dark, lanes, laneOf, horizontal } = inp;
  const r = clamp(Math.min(plot.width, plot.height) * 0.14, 16, 44);
  const th = clamp(r * 0.16, 3, 6);
  const cx = plot.x + plot.width / 2;
  const cy = plot.y + plot.height / 2;
  const phase = (t / 1150) * TAU;
  const breathe = 0.5 + 0.5 * Math.sin((t / 1500) * TAU);
  const A = lanes.length;
  const slotAngle = TAU / A;
  const len = A === 1 ? TAU * (0.2 + 0.45 * breathe) : slotAngle * (0.42 + 0.38 * breathe);
  const arcs = lanes.map((_, i) => ({
    start: phase + i * slotAngle - len / 2,
    end: phase + i * slotAngle + len / 2,
  }));
  const laneIx = (lane: number) => ((lane % A) + A) % A;
  const angle = (lane: number, u: number) => {
    const a = arcs[laneIx(lane)];
    return a.start + (a.end - a.start) * u;
  };
  const at = (lane: number, u: number) => {
    const a = angle(lane, u);
    return { x: cx + Math.sin(a) * r, y: cy - Math.cos(a) * r };
  };
  // The straight stroke an arc becomes on its way to being a line: centered, one per lane.
  const segLen = Math.min(plot.width * 0.5, len * r * 1.6 + 40);
  const segY = (lane: number) => cy + (laneIx(lane) - (A - 1) / 2) * Math.max(8, th * 3);
  return {
    draw(g, alpha) {
      g.save();
      g.globalAlpha = alpha;
      g.lineCap = 'round';
      g.lineWidth = th;
      g.strokeStyle = dark ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.05)';
      g.beginPath();
      g.arc(cx, cy, r, 0, TAU);
      g.stroke();
      lanes.forEach((l, i) => {
        g.strokeStyle = l.css;
        g.beginPath();
        g.arc(cx, cy, r, arcs[i].start - Math.PI / 2, arcs[i].end - Math.PI / 2);
        g.stroke();
      });
      g.restore();
    },
    source(base) {
      const mid = (s: MorphSlot) => at(s.lane, (s.t0 + s.t1) / 2);
      const bead = (p: { x: number; y: number }): MorphBox => ({
        x: p.x - th / 2,
        y: p.y - th / 2,
        width: th,
        height: th,
      });
      const isBar = (si: number) => BAR_TYPES.has(inp.series.find((x) => x.index === si)?.type ?? '');
      return {
        easing: 'cubicInOut',
        stagger: 0.4,
        order: (p) => clamp(horizontal ? (p.y - plot.y) / plot.height : (p.x - plot.x) / plot.width, 0, 1),
        slots: (items) => laneSlots(items, A, laneOf, inp.series.length <= 1),
        color: (_si, s) => lanes[laneIx(s.lane)].rgba,
        rectContext: (items) => columns(items, isBar, horizontal, base),
        // Bars: beads peel off the arc and sweep down onto the baseline under their category, where
        // each column (a whole stack, in order) rises from a sliver. Tiles and cells grow from beads.
        rect: (v, si, s, ctx) => ({
          from: bead(mid(s)),
          via: isBar(si) ? scaledBar(v, th * 1.5, ctx as Map<number, number>, horizontal, base) : undefined,
        }),
        // Points fan out sideways from the ring, then settle.
        point: (v, _si, s) => {
          const p = mid(s);
          return {
            from: { x: p.x, y: p.y, size: th },
            via: { x: v.x, y: p.y, size: v.size * 0.6 },
          };
        },
        // Arcs become the slices: each starts as its piece of a spinner arc and swells into place.
        arc: (v, _si, s) => {
          let a0 = angle(s.lane, s.t0);
          let a1 = angle(s.lane, s.t1);
          const turn = Math.round(((v.startAngle + v.endAngle) / 2 - (a0 + a1) / 2) / TAU) * TAU;
          a0 += turn;
          a1 += turn;
          return {
            from: {
              cx,
              cy,
              innerRadius: r - th / 2,
              outerRadius: r + th / 2,
              startAngle: a0,
              endAngle: a1,
            },
          };
        },
        mesh: (tri, _si, s) => {
          const out = new Float32Array(tri.length);
          const n = tri.length / 2;
          for (let k = 0; k < n; k++) {
            const p = at(s.lane, s.t0 + ((s.t1 - s.t0) * k) / Math.max(1, n - 1));
            out[k * 2] = p.x;
            out[k * 2 + 1] = p.y;
          }
          return out;
        },
        // Lines: the arc straightens into a level stroke at the center, then stretches into the line.
        path: (si, pts) => {
          const lane = laneOf(si);
          const n = Math.max(1, pts.length - 1);
          // Run along the arc in the direction that matches the line's (left to right), so the
          // stroke straightens without folding over itself.
          const flip = at(lane, 0).x > at(lane, 1).x;
          const from: MorphPos[] = pts.map((_, k) => {
            const p = at(lane, flip ? 1 - k / n : k / n);
            return { x: p.x, y: p.y, y0: p.y };
          });
          const y = segY(lane);
          const via: MorphPos[] = pts.map((_, k) => ({
            x: cx + (k / n - 0.5) * segLen,
            y,
            y0: y,
          }));
          return {
            from,
            via,
            stagger: 0.1,
            order: 'index',
            easing: 'cubicInOut',
            alpha0: 1,
          } satisfies MorphPathPlan;
        },
      };
    },
  };
}

/* ================================================================== orbit */

function orbit(inp: LoaderInput): LoaderFrame {
  const { plot, t, lanes, laneOf } = inp;
  const L = lanes.length;
  const N = Math.max(L * 3, 18);
  const R = Math.max(20, Math.min(plot.width, plot.height) * 0.3);
  const th = clamp(R * 0.05, 2.5, 4.5);
  const cx = plot.x + plot.width / 2;
  const cy = plot.y + plot.height / 2;
  const tilt = -0.3;
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const laneIx = (lane: number) => ((lane % L) + L) % L;
  /** Particle u (0..1) at time `ms`: calm elliptical orbits of varied size and speed, all clockwise. */
  const pos = (u: number, ms: number) => {
    const seed = Math.floor(u * 997);
    const rho = R * (0.4 + 0.6 * scatter01(seed, 3));
    const speed = 0.6 + 0.5 * scatter01(seed, 5);
    const a = u * TAU * 7 + (ms / 2400) * TAU * speed;
    const ex = rho * Math.cos(a);
    const ey = rho * Math.sin(a) * 0.5;
    return { x: cx + ex * ct - ey * st, y: cy + ex * st + ey * ct };
  };
  /** Direction a point on the orbit is moving in (unit vector). */
  const tangent = (u: number, ms: number) => {
    const a = pos(u, ms);
    const b = pos(u, ms + 16);
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
  };
  /** Each lane has a lead comet (particle j = lane); its items take companions spread around the swarm. */
  const laneU = (lane: number) => laneIx(lane) / N;
  const itemU = (s: MorphSlot) => (laneU(s.lane) + ((s.t0 + s.t1) / 2) * 0.37) % 1;
  const curveOut = (from: { x: number; y: number }, u: number, to: { x: number; y: number }) => {
    const d = tangent(u, t);
    const k = Math.hypot(to.x - from.x, to.y - from.y) * 0.5;
    return { x: from.x + d.x * k, y: from.y + d.y * k };
  };
  return {
    draw(g, alpha) {
      g.save();
      g.lineCap = 'round';
      for (let j = 0; j < N; j++) {
        const u = j / N;
        const color = lanes[j % L].css;
        const lead = j < L;
        // Comet trail: a fading line along the orbit behind the particle.
        const steps = lead ? 14 : 8;
        g.strokeStyle = color;
        for (let k = steps; k >= 1; k--) {
          const a = pos(u, t - k * 30);
          const b = pos(u, t - (k - 1) * 30);
          g.globalAlpha = alpha * (lead ? 0.55 : 0.3) * (1 - k / (steps + 1));
          g.lineWidth = th * (lead ? 0.9 : 0.6) * (1 - k / (steps + 2));
          g.beginPath();
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
          g.stroke();
        }
        const p = pos(u, t);
        g.globalAlpha = alpha * (lead ? 1 : 0.75);
        g.fillStyle = color;
        g.beginPath();
        g.arc(p.x, p.y, (th / 2) * (lead ? 1.35 : 0.9), 0, TAU);
        g.fill();
      }
      g.restore();
    },
    source() {
      return {
        easing: 'cubicInOut',
        stagger: 0.5,
        order: (p) => scatter01(Math.round(p.x), Math.round(p.y)),
        slots: (items) => laneSlots(items, L, laneOf, inp.series.length <= 1),
        color: (_si, s) => lanes[laneIx(s.lane)].rgba,
        // Bars, points and slices leave the swarm along curves that carry on their orbit.
        rect: (v, _si, s) => {
          const u = itemU(s);
          const p = pos(u, t);
          const c = curveOut(p, u, {
            x: v.x + v.width / 2,
            y: v.y + v.height / 2,
          });
          return {
            from: { x: p.x - th / 2, y: p.y - th / 2, width: th, height: th },
            via: { x: c.x - th / 2, y: c.y - th / 2, width: th, height: th },
          };
        },
        point: (v, _si, s) => {
          const u = itemU(s);
          const p = pos(u, t);
          const c = curveOut(p, u, v);
          return {
            from: { x: p.x, y: p.y, size: th },
            via: { x: c.x, y: c.y, size: th },
          };
        },
        arc: (v, _si, s) => {
          const u = itemU(s);
          const p = pos(u, t);
          const c = curveOut(p, u, { x: v.cx, y: v.cy });
          const dot = (q: { x: number; y: number }) => ({
            cx: q.x,
            cy: q.y,
            innerRadius: 0,
            outerRadius: th,
            startAngle: v.startAngle,
            endAngle: v.endAngle,
          });
          return { from: dot(p), via: dot(c) };
        },
        mesh: (tri, _si, s) => {
          const out = new Float32Array(tri.length);
          const n = tri.length / 2;
          const u = itemU(s);
          for (let k = 0; k < n; k++) {
            const p = pos(u, t - k * 12);
            out[k * 2] = p.x;
            out[k * 2 + 1] = p.y;
          }
          return out;
        },
        // Lines: the comet's trail is the line. Vertices start along the trail (the head last), then
        // the comet carries on along its orbit as the trail unfurls into the data.
        path: (si, pts) => {
          const u = laneU(laneOf(si));
          const n = Math.max(1, pts.length - 1);
          const trail = 900; // ms of orbit the trail covers
          const from: MorphPos[] = pts.map((_, k) => {
            const p = pos(u, t - (1 - k / n) * trail);
            return { x: p.x, y: p.y, y0: p.y };
          });
          const via: MorphPos[] = from.map((f, k) => {
            const d = tangent(u, t - (1 - k / n) * trail);
            const reach = Math.hypot(pts[k].x - f.x, pts[k].y - f.y) * 0.3;
            const y = f.y + d.y * reach;
            return { x: f.x + d.x * reach, y, y0: y };
          });
          return {
            from,
            via,
            stagger: 0.45,
            order: 'index',
            easing: 'cubicInOut',
            alpha0: 1,
          };
        },
      };
    },
  };
}

/* ================================================================== wave */

function wave(inp: LoaderInput): LoaderFrame {
  const { plot, t, lanes, laneOf, horizontal } = inp;
  const L = lanes.length;
  const th = clamp(Math.min(plot.width, plot.height) * 0.012, 2.5, 4);
  const cy = plot.y + plot.height / 2;
  const amp = Math.max(8, plot.height * 0.11);
  const lambda = Math.max(120, plot.width * 0.55);
  const spacing = Math.max(7, th * 2.6);
  const phase = (t / 1000) * TAU * 0.5;
  const laneIx = (lane: number) => ((lane % L) + L) % L;
  const clampX = (x: number) => clamp(x, plot.x, plot.x + plot.width);
  const y = (lane: number, x: number) => {
    const i = laneIx(lane);
    const u = clamp((x - plot.x) / plot.width, 0, 1);
    const env = Math.sin(Math.PI * u) ** 0.8;
    return cy + (i - (L - 1) / 2) * spacing + amp * env * Math.sin((TAU * (x - plot.x)) / lambda - phase + i * 0.9);
  };
  return {
    draw(g, alpha) {
      g.save();
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.lineWidth = th;
      g.globalAlpha = alpha;
      lanes.forEach((l, i) => {
        const grad = g.createLinearGradient(plot.x, 0, plot.x + plot.width, 0);
        const c = l.rgba;
        const clear = `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},0)`;
        grad.addColorStop(0, clear);
        grad.addColorStop(0.18, l.css);
        grad.addColorStop(0.82, l.css);
        grad.addColorStop(1, clear);
        g.strokeStyle = grad;
        g.beginPath();
        for (let x = plot.x; x <= plot.x + plot.width; x += 3) (x === plot.x ? g.moveTo : g.lineTo).call(g, x, y(i, x));
        g.stroke();
      });
      g.restore();
    },
    source() {
      return {
        easing: 'cubicOut',
        stagger: 0.45,
        order: (p) => clamp(horizontal ? (p.y - plot.y) / plot.height : (p.x - plot.x) / plot.width, 0, 1),
        slots: (items) => laneSlots(items, L, laneOf, inp.series.length <= 1),
        color: (_si, s) => lanes[laneIx(s.lane)].rgba,
        // Bars start as slivers of the wave (wide enough to close the gaps), then drop and grow.
        rect: (v, _si, s) => {
          if (horizontal) {
            // Horizontal bars: a sliver across the wave, at the point matching the bar's band.
            const u = clamp((v.y + v.height / 2 - plot.y) / Math.max(1, plot.height), 0, 1);
            const px = plot.x + plot.width * (0.1 + 0.8 * u);
            const h = v.height * 1.6;
            return { from: { x: px - th / 2, width: th, y: y(s.lane, px) - h / 2, height: h } };
          }
          const x = clampX(v.x + v.width / 2);
          const w = v.width * 1.6;
          return {
            from: {
              x: x - w / 2,
              width: w,
              y: y(s.lane, x) - th / 2,
              height: th,
            },
          };
        },
        point: (v, _si, s) => ({
          from: { x: clampX(v.x), y: y(s.lane, clampX(v.x)), size: th },
        }),
        arc: (v, _si, s) => {
          const x = plot.x + plot.width * (0.12 + 0.76 * ((s.t0 + s.t1) / 2));
          return {
            from: {
              ...v,
              cx: x,
              cy: y(s.lane, x),
              innerRadius: 0,
              outerRadius: th,
            },
          };
        },
        mesh: (tri, _si, s) => {
          const out = new Float32Array(tri.length);
          for (let i = 0; i < tri.length; i += 2) {
            const x = clampX(tri[i]);
            out[i] = x;
            out[i + 1] = y(s.lane, x);
          }
          return out;
        },
        // Lines snake out of their wave, head first, settling left to right.
        path: (si, pts) => ({
          from: pts.map((p) => {
            const x = clampX(p.x);
            const yy = y(laneOf(si), x);
            return { x, y: yy, y0: yy };
          }),
          stagger: 0.6,
          order: 'index',
          easing: 'cubicOut',
          alpha0: 1,
        }),
      };
    },
  };
}
