import { luminance, resolveColor, type ColorScheme, type RGBA } from '../theme/colors';
import { num } from '../svg/svg';

/**
 * Pattern fills: stripes, dots, hatching and the like drawn over (or instead of) a mark's fill color, so
 * items stay apart without color (color-blind readers, grayscale print, forced-colors mode).
 *
 * Patterns are laid out in screen pixels from the chart's top-left corner: they keep their size while
 * zooming and line up across neighbouring items. The GPU shaders (rect, arc and area marks), the SVG
 * `<pattern>` definitions, the D3 canvas painter and the PDF export draw the same geometry.
 */

/** Built-in pattern shapes. `'none'` draws the plain fill. */
export type PatternType = 'stripes' | 'stripes-reverse' | 'dots' | 'crosshatch' | 'grid' | 'zigzag' | 'none';

/** A pattern with options. */
export interface PatternOptions {
  type: PatternType;
  /** Color of the lines or dots. Default: white or black (whichever contrasts with the fill); the series color on translucent fills. */
  color?: string;
  /** Fill behind the pattern. Default: the item's own color. */
  background?: string;
  /** Size multiplier: 1 (default) draws tiles of about 8 px, 2 twice as large. */
  scale?: number;
  /**
   * Angle of the lines in degrees, counter-clockwise from horizontal. Defaults: stripes 45 (`/`),
   * stripes-reverse 135 (`\`, mirrored from the given angle), dots and crosshatch 45, grid and zigzag 0.
   */
  angle?: number;
}

/** A pattern name or a pattern with options. */
export type PatternInput = PatternType | PatternOptions;

/** The item a per-item `pattern` function is asked about. `index` is -1 for the series as a whole (legend). */
export interface PatternItemContext {
  seriesId: string;
  index: number;
  datum?: Record<string, unknown>;
  value?: number | null;
}

/** A series' `pattern` option: one pattern for every item, or a function choosing one per item (null: no pattern). */
export type SeriesPatternOption = PatternInput | ((item: PatternItemContext) => PatternInput | null | undefined);

/**
 * Chart-wide patterns. `'auto'` gives each series (or each slice, for item-colored series such as pies) the
 * next pattern of {@link AUTO_PATTERNS} along with its color; a list cycles through those patterns instead.
 * A series' own `pattern` wins (`'none'` keeps a series plain).
 */
export type PatternsMode = 'auto' | 'none' | readonly PatternType[];

/** The order `patterns: 'auto'` hands out patterns: the first series stays plain. */
export const AUTO_PATTERNS: readonly PatternType[] = ['none', 'stripes', 'dots', 'crosshatch', 'stripes-reverse', 'grid', 'zigzag'];

/** A resolved pattern, as marks draw it. */
export interface MarkPattern {
  type: Exclude<PatternType, 'none'>;
  /** Tile size, px. */
  tile: number;
  /** Line width (dot diameter for dots), px. */
  weight: number;
  /** Rotation of the tile, degrees, clockwise on screen (SVG `rotate`). */
  rotate: number;
  /** Line / dot color (straight alpha). */
  color: RGBA;
}

/** Shader ids of the pattern types (0 = none). */
export const PATTERN_KIND: Record<MarkPattern['type'], number> = { stripes: 1, 'stripes-reverse': 2, dots: 3, crosshatch: 4, grid: 5, zigzag: 6 };

const BASE: Record<MarkPattern['type'], { tile: number; weight: number; angle: number; mirror?: boolean }> = {
  stripes: { tile: 8, weight: 2.25, angle: 45 },
  'stripes-reverse': { tile: 8, weight: 2.25, angle: 45, mirror: true },
  dots: { tile: 7, weight: 3.5, angle: 45 },
  crosshatch: { tile: 8, weight: 1.5, angle: 45 },
  grid: { tile: 8, weight: 1.5, angle: 0 },
  zigzag: { tile: 10, weight: 1.5, angle: 0 },
};

/** True for a known pattern type other than `'none'`. */
export const isPatternType = (t: unknown): t is MarkPattern['type'] => typeof t === 'string' && t in BASE;

/** Default foreground for a fill: the series color itself on faint fills, else white or black for contrast. */
function foreground(bg: RGBA): RGBA {
  if (bg[3] < 0.6) return [bg[0], bg[1], bg[2], 1];
  return luminance(bg) > 0.4 ? [0, 0, 0, 0.5] : [1, 1, 1, 0.75];
}

const round = (v: number, step: number) => Math.round(v / step) * step;

/**
 * Resolves a pattern for an item filled with `fill`: the fill to draw (`background` replaces it) and the
 * pattern on top, or null for a plain fill.
 */
export function resolvePattern(input: PatternInput | null | undefined, fill: RGBA, scheme: ColorScheme = 'light'): { fill: RGBA; pattern: MarkPattern | null } {
  if (!input) return { fill, pattern: null };
  const o: PatternOptions = typeof input === 'string' ? { type: input } : input;
  const bg = o.background ? resolveColor(o.background, scheme) : fill;
  if (!isPatternType(o.type)) return { fill: bg, pattern: null };
  const base = BASE[o.type];
  const scale = Math.min(8, Math.max(0.25, Number.isFinite(o.scale) ? o.scale! : 1));
  const angle = Number.isFinite(o.angle) ? o.angle! : base.angle;
  const visual = base.mirror ? 180 - angle : angle;
  // Screen y points down: a line rising at `visual` degrees is the tile rotated by -visual.
  let rotate = -visual % 360;
  if (rotate <= -180) rotate += 360;
  if (rotate > 180) rotate -= 360;
  return {
    fill: bg,
    pattern: {
      type: o.type,
      // Quantized to what the GPU attribute holds (1/8 px), so every renderer draws the same tile.
      tile: Math.min(255, round(base.tile * scale, 0.125)),
      weight: Math.min(127, Math.max(0.125, round(base.weight * scale, 0.125))),
      rotate: round(rotate === 0 ? 0 : rotate, 0.01),
      color: o.color ? resolveColor(o.color, scheme) : foreground(bg),
    },
  };
}

/** What a series reads its pattern from. */
export interface PatternSeries {
  id: string;
  index: number;
  options: { pattern?: SeriesPatternOption };
}

/** An item of a series: its index and row; `cycle` is its place in the `'auto'` cycle (default: the series index). */
export interface PatternItem {
  index: number;
  datum?: Record<string, unknown>;
  value?: number | null;
  /** The item's own pattern (e.g. a pie row's `pattern`), which wins over the series'. */
  own?: PatternInput | null;
  cycle?: number;
}

/** The chart-wide patterns mode, from the theme (`theme.patterns`, also set by `ChartOptions.patterns`). */
export function patternsMode(theme: unknown): PatternsMode | undefined {
  return (theme as { patterns?: PatternsMode } | null | undefined)?.patterns;
}

/**
 * The pattern input of a series (or one of its items): the item's own pattern, the series `pattern` option
 * (or what its function returns), else the chart's `'auto'` cycle. Null for a plain fill.
 */
export function patternInputOf(s: PatternSeries, theme: unknown, item?: PatternItem): PatternInput | null {
  if (item?.own !== undefined && item.own !== null) return item.own;
  const opt = s.options.pattern;
  if (typeof opt === 'function') {
    const r = opt({ seriesId: s.id, index: item?.index ?? -1, datum: item?.datum, value: item?.value });
    if (r !== undefined) return r;
  } else if (opt !== undefined && opt !== null) return opt;
  const mode = patternsMode(theme);
  if (!mode || mode === 'none') return null;
  const list = mode === 'auto' ? AUTO_PATTERNS : mode;
  if (!list.length) return null;
  const k = item?.cycle ?? s.index;
  return list[((k % list.length) + list.length) % list.length] ?? null;
}

/**
 * Fill and pattern of a series item filled with `color`: what the series hands its mark. Without any pattern
 * this returns `color` and null, so series can call it unconditionally.
 */
export function patternFill(s: PatternSeries, theme: { scheme?: ColorScheme } | unknown, color: RGBA, item?: PatternItem): { fill: RGBA; pattern: MarkPattern | null } {
  const input = patternInputOf(s, theme, item);
  if (!input) return { fill: color, pattern: null };
  return resolvePattern(input, color, (theme as { scheme?: ColorScheme } | null)?.scheme ?? 'light');
}

/** The theme with `ChartOptions.patterns` applied (it wins over `theme.patterns`). */
export function withPatterns<T extends object>(theme: T, mode: PatternsMode | undefined): T {
  return mode === undefined ? theme : { ...theme, patterns: mode };
}

/** Swatches show patterns a little smaller than the marks, so a 12 px swatch holds a recognizable piece. */
const SWATCH_SCALE = 0.75;

/** A series as legends see it. */
interface LegendSeries extends PatternSeries {
  color: RGBA;
  points: ReadonlyArray<{ index: number; datum?: Record<string, unknown>; y?: number | null; color?: RGBA }>;
}

/**
 * Sets `pattern` on legend entries whose series (or item, for entries with a `dataIndex`) is patterned, so
 * the swatch shows it. Entries of line and gradient legends are left alone. Returns `entries`.
 */
export function legendPatterns<E extends { seriesIndex: number; dataIndex?: number; shape: string; pattern?: SvgPattern }>(entries: E[], series: ReadonlyArray<LegendSeries>, theme: unknown): E[] {
  const scheme = (theme as { scheme?: ColorScheme } | null)?.scheme ?? 'light';
  for (const e of entries) {
    if (e.shape === 'line' || e.shape === 'gradient') continue;
    const s = series.find((x) => x.index === e.seriesIndex);
    if (!s) continue;
    const p = e.dataIndex !== undefined ? s.points.find((q) => q.index === e.dataIndex) : undefined;
    const item: PatternItem | undefined = p ? { index: p.index, datum: p.datum, value: p.y, cycle: p.index, own: (p.datum?.pattern as PatternInput | undefined) ?? null } : undefined;
    const input = patternInputOf(s, theme, item);
    if (!input) continue;
    const r = resolvePattern(scaleInput(input, SWATCH_SCALE), p?.color ?? s.color, scheme);
    if (r.pattern) e.pattern = svgPattern(r.pattern, r.fill);
  }
  return entries;
}

const scaleInput = (input: PatternInput, k: number): PatternInput => {
  const o: PatternOptions = typeof input === 'string' ? { type: input } : input;
  return { ...o, scale: (o.scale ?? 1) * k };
};

/* ------------------------------------------------------------------ GPU encoding */

/**
 * Packs a pattern into two floats and a color for a mark's instance buffer: `f32[o]` holds kind, tile and
 * weight (kind + 8 × tile·8 + 16384 × weight·8, exact in a float), `f32[o + 1]` the rotation in radians and
 * `u32[o + 2]` the foreground color (RGBA8).
 */
export function writePattern(f32: Float32Array, u32: Uint32Array, o: number, p: MarkPattern | null | undefined): void {
  if (!p) {
    f32[o] = 0;
    f32[o + 1] = 0;
    u32[o + 2] = 0;
    return;
  }
  const tile = Math.min(2047, Math.max(1, Math.round(p.tile * 8)));
  const weight = Math.min(1023, Math.max(1, Math.round(p.weight * 8)));
  f32[o] = PATTERN_KIND[p.type] + 8 * tile + 16384 * weight;
  f32[o + 1] = (p.rotate * Math.PI) / 180;
  u32[o + 2] = packRgba(p.color);
}

/** Uniform form of a pattern: (kind, tile, rotation in radians, weight) and its color. */
export function patternUniforms(p: MarkPattern | null | undefined): { pattern: [number, number, number, number]; color: [number, number, number, number] } {
  if (!p) return { pattern: [0, 0, 0, 0], color: [0, 0, 0, 0] };
  return { pattern: [PATTERN_KIND[p.type], p.tile, (p.rotate * Math.PI) / 180, p.weight], color: [p.color[0], p.color[1], p.color[2], p.color[3] ?? 1] };
}

function packRgba(c: readonly number[]): number {
  const b = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return (b(c[0]) | (b(c[1]) << 8) | (b(c[2]) << 16) | (b(c[3] ?? 1) << 24)) >>> 0;
}

/**
 * GLSL: `decodePattern` (vertex stage) unpacks the attribute written by `writePattern` into (kind, tile,
 * rotation, weight); `patternMask` gives the foreground coverage at a screen position (CSS px) and
 * `patternOver` paints the foreground over a premultiplied fill. Needs `u.dpr`.
 */
export const PATTERN_GLSL = /* glsl */ `
vec4 decodePattern(vec2 a) {
  float v = a.x;
  float r = floor(v / 8.0);
  return vec4(floor(v - r * 8.0 + 0.5), mod(r, 2048.0) / 8.0, a.y, floor(r / 2048.0) / 8.0);
}
float patLine(float y, float t, float w) {
  float d = abs(fract(y / t + 0.5) - 0.5) * t;
  return clamp((w * 0.5 - d) * u.dpr + 0.5, 0.0, 1.0);
}
float patternMask(vec2 p, vec4 pat) {
  float kind = floor(pat.x + 0.5);
  if (kind < 0.5) return 0.0;
  float t = max(pat.y, 1.0);
  float w = pat.w;
  float c = cos(pat.z);
  float s = sin(pat.z);
  vec2 q = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
  if (kind < 2.5) return patLine(q.y, t, w);
  if (kind < 3.5) {
    vec2 g = (fract(q / t) - 0.5) * t;
    return clamp((w * 0.5 - length(g)) * u.dpr + 0.5, 0.0, 1.0);
  }
  if (kind < 5.5) return max(patLine(q.x, t, w), patLine(q.y, t, w));
  float a = t * 0.25;
  float tri = (abs(fract(q.x / t) * 2.0 - 1.0) - 0.5) * 2.0 * a;
  float y = q.y - t * 0.5 - tri;
  float d = abs(y - t * floor(y / t + 0.5)) * 0.70710678;
  return clamp((w * 0.5 - d) * u.dpr + 0.5, 0.0, 1.0);
}
vec4 patternOver(vec4 fillPm, vec2 p, vec4 pat, vec4 fg, float fade) {
  if (pat.x < 0.5) return fillPm;
  float k = patternMask(p, pat) * fg.a;
  return vec4(fg.rgb * (k * fade), k * fade) + fillPm * (1.0 - k);
}
`;

/** WGSL versions of {@link PATTERN_GLSL}. */
export const PATTERN_WGSL = /* wgsl */ `
fn decodePattern(a: vec2f) -> vec4f {
  let v = a.x;
  let r = floor(v / 8.0);
  return vec4f(floor(v - r * 8.0 + 0.5), (r - 2048.0 * floor(r / 2048.0)) / 8.0, a.y, floor(r / 2048.0) / 8.0);
}
fn patLine(y: f32, t: f32, w: f32) -> f32 {
  let d = abs(fract(y / t + 0.5) - 0.5) * t;
  return clamp((w * 0.5 - d) * u.dpr + 0.5, 0.0, 1.0);
}
fn patternMask(p: vec2f, pat: vec4f) -> f32 {
  let kind = floor(pat.x + 0.5);
  if (kind < 0.5) { return 0.0; }
  let t = max(pat.y, 1.0);
  let w = pat.w;
  let c = cos(pat.z);
  let s = sin(pat.z);
  let q = vec2f(c * p.x + s * p.y, -s * p.x + c * p.y);
  if (kind < 2.5) { return patLine(q.y, t, w); }
  if (kind < 3.5) {
    let g = (fract(q / t) - 0.5) * t;
    return clamp((w * 0.5 - length(g)) * u.dpr + 0.5, 0.0, 1.0);
  }
  if (kind < 5.5) { return max(patLine(q.x, t, w), patLine(q.y, t, w)); }
  let a = t * 0.25;
  let tri = (abs(fract(q.x / t) * 2.0 - 1.0) - 0.5) * 2.0 * a;
  let y = q.y - t * 0.5 - tri;
  let d = abs(y - t * floor(y / t + 0.5)) * 0.70710678;
  return clamp((w * 0.5 - d) * u.dpr + 0.5, 0.0, 1.0);
}
fn patternOver(fillPm: vec4f, p: vec2f, pat: vec4f, fg: vec4f, fade: f32) -> vec4f {
  if (pat.x < 0.5) { return fillPm; }
  let k = patternMask(p, pat) * fg.a;
  return vec4f(fg.rgb * (k * fade), k * fade) + fillPm * (1.0 - k);
}
`;

/* ------------------------------------------------------------------ vector geometry */

/** The vector form of a pattern: a tile (user-space units, rotated) with a background and one foreground path. */
export interface SvgPattern {
  id: string;
  type: MarkPattern['type'];
  tile: number;
  weight: number;
  rotate: number;
  color: RGBA;
  background: RGBA;
}

const hex2 = (v: number) =>
  Math.round(Math.min(1, Math.max(0, v)) * 255)
    .toString(16)
    .padStart(2, '0');
const hex = (c: readonly number[]) => `${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}${hex2(c[3] ?? 1)}`;
const idNum = (v: number) => String(num(v)).replace('-', 'm').replace('.', '_');

/**
 * The SVG pattern of `p` over `background`. Its id is derived from its content, so items that look the
 * same share one definition and documents that combine several exports never clash.
 */
export function svgPattern(p: MarkPattern, background: RGBA): SvgPattern {
  const id = `rgl-pat-${PATTERN_KIND[p.type]}-${idNum(p.tile)}-${idNum(p.weight)}-${idNum(p.rotate)}-${hex(p.color)}-${hex(background)}`;
  return { id, type: p.type, tile: p.tile, weight: p.weight, rotate: p.rotate, color: p.color, background };
}

/**
 * Paint attributes of a shape filled with pattern `p` over `fill`, and the pattern it references. `alpha`
 * (mark opacity) goes on the shape; the fill's own alpha stays inside the pattern, as the shaders blend it.
 */
export function patternPaint(p: MarkPattern, fill: RGBA, alpha = 1): { attrs: Record<string, string | number>; pattern: SvgPattern } {
  const pattern = svgPattern(p, fill);
  const attrs: Record<string, string | number> = { fill: `url(#${pattern.id})` };
  if (alpha < 1) attrs['fill-opacity'] = num(alpha);
  return { attrs, pattern };
}

/** Foreground of a pattern tile (pattern space, tile `0..t`): a path either stroked (lines) or filled (dots). */
export function patternForeground(p: { type: MarkPattern['type']; tile: number; weight: number }): { d: string; stroke: boolean } {
  const t = p.tile;
  const n = num;
  switch (p.type) {
    case 'dots': {
      const r = p.weight / 2;
      const c = t / 2;
      return { d: `M${n(c - r)},${n(c)}a${n(r)},${n(r)} 0 1 0 ${n(2 * r)},0a${n(r)},${n(r)} 0 1 0 ${n(-2 * r)},0Z`, stroke: false };
    }
    case 'crosshatch':
    case 'grid':
      return { d: `M0,0H${n(t)}M0,${n(t)}H${n(t)}M0,0V${n(t)}M${n(t)},0V${n(t)}`, stroke: true };
    case 'zigzag': {
      const a = t / 4;
      const m = t / 2;
      return { d: `M${n(-m)},${n(m - a)}L0,${n(m + a)}L${n(m)},${n(m - a)}L${n(t)},${n(m + a)}L${n(t + m)},${n(m - a)}`, stroke: true };
    }
    default:
      return { d: `M0,0H${n(t)}M0,${n(t)}H${n(t)}`, stroke: true };
  }
}

const rgb = (c: readonly number[]) => `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;

/** Attributes of a pattern's parts (shared by the string export and the live D3 renderer). */
export function patternParts(p: SvgPattern): {
  pattern: Record<string, string | number>;
  background: Record<string, string | number> | null;
  foreground: Record<string, string | number>;
} {
  const t = num(p.tile);
  const pattern: Record<string, string | number> = { id: p.id, patternUnits: 'userSpaceOnUse', width: t, height: t };
  if (p.rotate) pattern.patternTransform = `rotate(${num(p.rotate)})`;
  const ba = p.background[3] ?? 1;
  const background = ba > 0 ? { class: 'rgl-pat-bg', width: t, height: t, fill: rgb(p.background), ...(ba < 1 ? { 'fill-opacity': num(ba) } : {}) } : null;
  const fg = patternForeground(p);
  const fa = p.color[3] ?? 1;
  const foreground: Record<string, string | number> = fg.stroke
    ? { class: 'rgl-pat-fg', d: fg.d, fill: 'none', stroke: rgb(p.color), 'stroke-width': num(p.weight), ...(p.type === 'zigzag' ? { 'stroke-linejoin': 'miter' } : {}) }
    : { class: 'rgl-pat-fg', d: fg.d, fill: rgb(p.color) };
  if (fa < 1) foreground[fg.stroke ? 'stroke-opacity' : 'fill-opacity'] = num(fa);
  return { pattern, background, foreground };
}

const attrString = (a: Record<string, string | number>) => {
  let s = '';
  for (const k in a) s += ` ${k}="${String(a[k]).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)}"`;
  return s;
};

/** `<pattern>` markup of an SVG pattern. */
export function patternMarkup(p: SvgPattern): string {
  const parts = patternParts(p);
  return `<pattern${attrString(parts.pattern)}>${parts.background ? `<rect${attrString(parts.background)}/>` : ''}<path${attrString(parts.foreground)}/></pattern>`;
}
