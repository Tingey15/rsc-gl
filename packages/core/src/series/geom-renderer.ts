import type { SvgNode } from '../svg/nodes';
import type { GpuDevice, RenderPass } from '@rsc-gl/gpu';
import { EASING_ID, ease } from '../animation/easing';
import { fitText } from '../components/fit-text';
import { ArcMark, type ArcAttrs } from '../marks/arc-mark';
import type { FrameState, MarkItem } from '../marks/instance-mark';
import { MeshMark, hitTriangles, type MeshItem } from '../marks/mesh-mark';
import { LineMark, type LineStyle, type PathPoint } from '../marks/path-mark';
import { PointMark, type PointAttrs } from '../marks/point-mark';
import { RectMark, type RectAttrs, type RectStyle } from '../marks/rect-mark';
import { patternFill, patternsMode, type MarkPattern, type PatternInput } from '../marks/pattern';
import type { RGBA } from '../theme/colors';
import type { TooltipItem } from '../types';
import type { HitResult, LayoutContext, ResolvedSeries, SeriesRenderer } from './types';
import { indexBy } from './lookup';

export interface GeomLabel {
  text: string;
  x: number;
  y: number;
  color?: string;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  /** CSS font weight / size override, e.g. '600 12px'. */
  font?: string;
  /** Hide when wider than this (px), or with `overflow: 'ellipsis'` cut to fit. */
  maxWidth?: number;
  /** What a label wider than `maxWidth` does. Default 'hide'. */
  overflow?: 'hide' | 'ellipsis';
  /** Paints a rounded badge behind the text. */
  background?: string;
}

export type GeomHit =
  | { kind: 'rect'; key: string; series: ResolvedSeries; dataIndex: number; anchor: { x: number; y: number } }
  | { kind: 'mesh'; key: string; series: ResolvedSeries; dataIndex: number; anchor: { x: number; y: number } }
  | { kind: 'arc'; key: string; series: ResolvedSeries; dataIndex: number; anchor: { x: number; y: number } }
  | { kind: 'circle'; key: string; series: ResolvedSeries; dataIndex: number; anchor: { x: number; y: number }; cx: number; cy: number; r: number }
  /** Keyboard focus target only (an item without its own shape, e.g. a group or the reverse half of a two-way flow); never hit by the pointer. */
  | { kind: 'anchor'; key: string; series: ResolvedSeries; dataIndex: number; anchor: { x: number; y: number } };

export interface GeomLine {
  key: string;
  points: PathPoint[];
  style: LineStyle;
  /** Series the line belongs to (chrome such as grid lines has none); used by the loading morph. */
  seriesIndex?: number;
}

export interface GeomOutput {
  rects?: MarkItem<RectAttrs>[];
  rectStyle?: Partial<RectStyle>;
  meshes?: MeshItem[];
  arcs?: MarkItem<ArcAttrs>[];
  arcStyle?: { padding?: number; cornerRadius?: number; hoverGrow?: number };
  points?: MarkItem<PointAttrs>[];
  lines?: GeomLine[];
  labels?: GeomLabel[];
  hits?: GeomHit[];
  /** Items listed in the axis tooltip for a category. */
  axisItems?: (index: number, value: unknown) => TooltipItem[];
}

/**
 * Base renderer for series built from marks: subclasses return geometry,
 * this class keeps the GPU marks, animates them, fades labels in, and
 * performs hit testing on the animated (on-screen) state.
 */
export abstract class GeomRenderer implements SeriesRenderer {
  private rects: RectMark | null = null;
  private meshes: MeshMark | null = null;
  private arcs: ArcMark | null = null;
  private points: PointMark | null = null;
  private lines = new Map<string, LineMark>();
  private lineOrder: string[] = [];
  private labels: GeomLabel[] = [];
  private hits: GeomHit[] = [];
  private labelStart = 0;
  private labelDuration = 0;
  private axisItems: GeomOutput['axisItems'];

  constructor(protected device: GpuDevice) {}

  /**
   * How `patterns: 'auto'` reaches this renderer's rects and arcs: one pattern per series, one per item (series
   * whose items carry their own colors, such as slices or categories), or none (cells colored by value,
   * chrome). A series' own `pattern` option applies either way.
   */
  protected autoPatterns: 'series' | 'item' | null = null;

  protected abstract build(series: ResolvedSeries[], ctx: LayoutContext): GeomOutput;

  /** Gives the rects and arcs of patterned series their pattern (and fill, when the pattern sets a background). */
  private applyPatterns(out: GeomOutput, series: ResolvedSeries[], ctx: LayoutContext): void {
    if (!out.rects?.length && !out.arcs?.length) return;
    const mode = patternsMode(ctx.theme);
    const auto = !!this.autoPatterns && !!mode && mode !== 'none';
    const patterned = series.filter((s) => auto || s.options.pattern !== undefined);
    if (!patterned.length) return;
    const bySeries = new Map(patterned.map((s) => [s.index, { s, points: null as Map<number, ResolvedSeries['points'][number]> | null }]));
    const apply = <T extends { color: RGBA; pattern?: MarkPattern | null }>(items: MarkItem<T>[] | undefined) => {
      for (const it of items ?? []) {
        if (it.seriesIndex < 0 || it.value.pattern !== undefined) continue;
        const e = bySeries.get(it.seriesIndex);
        if (!e) continue;
        e.points ??= new Map(e.s.points.map((q) => [q.index, q]));
        const p = it.dataIndex >= 0 ? e.points.get(it.dataIndex) : undefined;
        const own = (p?.datum?.pattern as PatternInput | undefined) ?? null;
        const r = patternFill(e.s, ctx.theme, it.value.color, { index: it.dataIndex, datum: p?.datum, value: p?.y, own, cycle: this.autoPatterns === 'item' && it.dataIndex >= 0 ? it.dataIndex : undefined });
        if (!r.pattern && r.fill === it.value.color) continue;
        it.value = { ...it.value, color: r.fill, pattern: r.pattern };
        if (it.enter) it.enter = { ...it.enter, pattern: r.pattern };
        if (it.exit) it.exit = { ...it.exit, pattern: r.pattern };
      }
    };
    apply(out.rects);
    apply(out.arcs);
  }

  layout(all: ResolvedSeries[], ctx: LayoutContext): void {
    const shown = all.filter((s) => !s.hidden);
    const out = this.build(shown, ctx);
    this.applyPatterns(out, shown, ctx);
    const t = ctx.transition;
    if (out.rects || this.rects) {
      this.rects ??= new RectMark(this.device);
      this.rects.style = { strokeColor: [0, 0, 0, 0], strokeWidth: 0, hoverGrow: 0, ...out.rectStyle };
      this.rects.update(out.rects ?? [], t, ctx.now);
    }
    if (out.meshes || this.meshes) {
      this.meshes ??= new MeshMark(this.device);
      this.meshes.update(out.meshes ?? [], t, ctx.now);
    }
    if (out.arcs || this.arcs) {
      this.arcs ??= new ArcMark(this.device);
      this.arcs.padding = out.arcStyle?.padding ?? 1;
      this.arcs.cornerRadius = out.arcStyle?.cornerRadius ?? 0;
      this.arcs.hoverGrow = out.arcStyle?.hoverGrow ?? 4;
      this.arcs.update(out.arcs ?? [], t, ctx.now);
    }
    if (out.points || this.points) {
      this.points ??= new PointMark(this.device);
      this.points.strokeWidth = 1.5;
      this.points.update(out.points ?? [], t, ctx.now);
    }
    const seen = new Set<string>();
    for (const l of out.lines ?? []) {
      seen.add(l.key);
      let m = this.lines.get(l.key);
      if (!m) {
        m = new LineMark(this.device);
        this.lines.set(l.key, m);
      }
      m.style = l.style;
      m.morphSeries = l.seriesIndex;
      m.update(l.points, t, ctx.now, (p) => ({ x: p.x, y: l.points[0]?.y ?? p.y, y0: 0 }));
    }
    for (const [k, m] of this.lines) {
      if (!seen.has(k)) {
        m.destroy();
        this.lines.delete(k);
      }
    }
    this.lineOrder = (out.lines ?? []).map((l) => l.key);
    this.labels = out.labels ?? [];
    this.hits = out.hits ?? [];
    this.axisItems = out.axisItems;
    this.labelStart = ctx.now;
    this.labelDuration = ctx.firstRender ? t.duration : 0;
  }

  draw(pass: RenderPass, frame: FrameState): void {
    this.meshes?.draw(pass, frame);
    this.rects?.draw(pass, frame);
    this.arcs?.draw(pass, frame);
    for (const k of this.lineOrder) this.lines.get(k)?.draw(pass, frame);
    this.points?.draw(pass, frame);
  }

  drawOverlay(g: CanvasRenderingContext2D, ctx: LayoutContext, now: number): void {
    if (!this.labels.length) return;
    // Labels fade in during the entrance (second half of the animation).
    const raw = this.labelDuration > 0 ? (now - this.labelStart) / this.labelDuration : 1;
    const a = ease(Math.min(1, Math.max(0, raw * 2 - 1)), EASING_ID.cubicOut);
    if (a <= 0) return;
    g.save();
    g.globalAlpha = a;
    for (const l of this.labels) {
      g.font = `${l.font ?? `500 ${ctx.theme.fontSize}px`} ${ctx.theme.fontFamily}`;
      let text = l.text;
      if (l.maxWidth !== undefined && g.measureText(text).width > l.maxWidth) {
        text = l.overflow === 'ellipsis' ? fitText(g, text, l.maxWidth) : '';
        if (!text) continue;
      }
      g.textAlign = l.align ?? 'center';
      g.textBaseline = l.baseline ?? 'middle';
      if (l.background) {
        const w = g.measureText(text).width + 10;
        const h = ctx.theme.fontSize + 6;
        const x0 = l.align === 'left' ? l.x - 5 : l.align === 'right' ? l.x - w + 5 : l.x - w / 2;
        const y0 = l.baseline === 'top' ? l.y - 3 : l.baseline === 'bottom' ? l.y - h + 3 : l.y - h / 2;
        g.fillStyle = l.background;
        g.beginPath();
        g.roundRect(x0, y0, w, h, 4);
        g.fill();
      }
      g.fillStyle = l.color ?? ctx.theme.textColor;
      g.fillText(text, l.x, l.y);
    }
    g.restore();
  }

  svgNodes(frame: FrameState): SvgNode[] {
    const { now, highlight: hl } = frame;
    const live = !frame.exporting;
    const out: SvgNode[] = [];
    if (this.meshes) out.push(...this.meshes.svgNodes(now, hl, live));
    if (this.rects) out.push(...this.rects.svgNodes(now, hl, live));
    if (this.arcs) out.push(...this.arcs.svgNodes(now, hl, live));
    for (const k of this.lineOrder) {
      const m = this.lines.get(k);
      if (m) out.push(...m.svgNodes(now, 1, live));
    }
    if (this.points) out.push(...this.points.svgNodes(now, hl, live));
    return out;
  }

  toSvg(now: number): string {
    return [this.meshes?.toSvg(now) ?? '', this.rects?.toSvg(now) ?? '', this.arcs?.toSvg(now) ?? '', ...this.lineOrder.map((k) => this.lines.get(k)?.toSvg(now) ?? ''), this.points?.toSvg(now) ?? ''].join('');
  }

  hitTest(x: number, y: number, _ctx: LayoutContext, now: number): HitResult | null {
    // The last hit drawn is on top: search from the end and stop at the first one under the pointer.
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const h = this.hits[i];
      if (h.series.options.excludeFromInteraction || h.kind === 'anchor') continue;
      let inside = false;
      let distance = 0;
      if (h.kind === 'rect') {
        const r = this.rects?.currentState(h.key, now);
        inside = !!r && x >= Math.min(r.x, r.x + r.width) - 1 && x <= Math.max(r.x, r.x + r.width) + 1 && y >= Math.min(r.y, r.y + r.height) - 1 && y <= Math.max(r.y, r.y + r.height) + 1;
      } else if (h.kind === 'mesh') {
        const tri = this.meshes?.current(h.key, now);
        inside = !!tri && hitTriangles(tri, x, y);
      } else if (h.kind === 'arc') {
        const a = this.arcs?.currentState(h.key, now);
        if (a) {
          const dx = x - a.cx;
          const dy = y - a.cy;
          const r = Math.hypot(dx, dy);
          let ang = Math.atan2(dx, -dy);
          while (ang < a.startAngle) ang += Math.PI * 2;
          while (ang >= a.startAngle + Math.PI * 2) ang -= Math.PI * 2;
          inside = r >= a.innerRadius && r <= a.outerRadius && ang <= a.endAngle;
        }
      } else {
        distance = Math.hypot(x - h.cx, y - h.cy) - h.r;
        inside = distance <= 0;
      }
      if (inside) return { series: h.series, dataIndex: h.dataIndex, anchor: h.anchor, distance: Math.max(0, distance) };
    }
    return null;
  }

  itemsAtIndex(index: number, value: unknown): TooltipItem[] {
    return this.axisItems?.(index, value) ?? [];
  }

  itemAnchor(seriesId: string, dataIndex: number): { x: number; y: number } | null {
    return indexBy(this.hits, (h) => `${h.series.id}|${h.dataIndex}`).get(`${seriesId}|${dataIndex}`)?.anchor ?? null;
  }

  isAnimating(now: number): boolean {
    return (
      !!this.rects?.isAnimating(now) ||
      !!this.meshes?.isAnimating(now) ||
      !!this.arcs?.isAnimating(now) ||
      !!this.points?.isAnimating(now) ||
      [...this.lines.values()].some((l) => l.isAnimating(now)) ||
      (this.labelDuration > 0 && now - this.labelStart < this.labelDuration)
    );
  }

  setDevice(device: GpuDevice): void {
    this.device = device;
    this.rects?.setDevice(device);
    this.meshes?.setDevice(device);
    this.arcs?.setDevice(device);
    this.points?.setDevice(device);
    for (const l of this.lines.values()) l.setDevice(device);
  }

  destroy(): void {
    this.rects?.destroy();
    this.meshes?.destroy();
    this.arcs?.destroy();
    this.points?.destroy();
    for (const l of this.lines.values()) l.destroy();
    this.lines.clear();
  }
}
