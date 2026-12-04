import type { RGBA } from '../theme/colors';

/** Escapes text for XML. */
export const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);

/**
 * Rounds a coordinate to 2 decimals. Non-finite input stays NaN rather than
 * becoming 0 (which would draw at the top-left edge): callers skip such points.
 */
const n = (v: number) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : Number.NaN);
const finite = (...vs: number[]) => vs.every(Number.isFinite);

/** Rectangle path with per-corner radii [tl, tr, br, bl]. */
export function roundRectPath(x: number, y: number, w: number, h: number, r: [number, number, number, number]): string {
  if (!finite(x, y, w, h)) return '';
  const [tl, tr, br, bl] = r.map((v) => Math.max(0, Math.min(v, w / 2, h / 2)));
  return `M${n(x + tl)},${n(y)}H${n(x + w - tr)}${tr ? `A${n(tr)},${n(tr)} 0 0 1 ${n(x + w)},${n(y + tr)}` : ''}V${n(y + h - br)}${br ? `A${n(br)},${n(br)} 0 0 1 ${n(x + w - br)},${n(y + h)}` : ''}H${n(x + bl)}${bl ? `A${n(bl)},${n(bl)} 0 0 1 ${n(x)},${n(y + h - bl)}` : ''}V${n(y + tl)}${tl ? `A${n(tl)},${n(tl)} 0 0 1 ${n(x + tl)},${n(y)}` : ''}Z`;
}

/** SVG path for a symbol of diameter `size` centered at (x, y). Shape ids match the GPU shader. */
export function symbolPath(shape: number, x: number, y: number, size: number): string {
  if (!finite(x, y, size)) return '';
  const r = size / 2;
  switch (shape) {
    case 1:
      return `M${n(x - r * 0.9)},${n(y - r * 0.9)}h${n(r * 1.8)}v${n(r * 1.8)}h${n(-r * 1.8)}Z`;
    case 2:
      return roundRectPath(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8, [r * 0.3, r * 0.3, r * 0.3, r * 0.3]);
    case 3:
      return `M${n(x)},${n(y - r)}L${n(x + r)},${n(y)}L${n(x)},${n(y + r)}L${n(x - r)},${n(y)}Z`;
    case 4:
      return `M${n(x)},${n(y - r)}L${n(x + r)},${n(y + r * 0.8)}L${n(x - r)},${n(y + r * 0.8)}Z`;
    case 5:
      return `M${n(x)},${n(y + r)}L${n(x + r)},${n(y - r * 0.8)}L${n(x - r)},${n(y - r * 0.8)}Z`;
    case 6: {
      const t = r * 0.3;
      return `M${n(x - t)},${n(y - r)}h${n(2 * t)}v${n(r - t)}h${n(r - t)}v${n(2 * t)}h${n(-(r - t))}v${n(r - t)}h${n(-2 * t)}v${n(-(r - t))}h${n(-(r - t))}v${n(-2 * t)}h${n(r - t)}Z`;
    }
    case 7:
      return `M${n(x + r)},${n(y)}L${n(x - r * 0.8)},${n(y - r)}L${n(x - r * 0.8)},${n(y + r)}Z`;
    default:
      return `M${n(x - r)},${n(y)}a${n(r)},${n(r)} 0 1 0 ${n(2 * r)},0a${n(r)},${n(r)} 0 1 0 ${n(-2 * r)},0Z`;
  }
}

/** Path made of triangles (xy pairs, 3 vertices each). Triangles with a non-finite vertex are skipped. */
export function trianglesPath(tri: ArrayLike<number>): string {
  let d = '';
  for (let i = 0; i + 5 < tri.length; i += 6) {
    if (!finite(tri[i], tri[i + 1], tri[i + 2], tri[i + 3], tri[i + 4], tri[i + 5])) continue;
    d += `M${n(tri[i])},${n(tri[i + 1])}L${n(tri[i + 2])},${n(tri[i + 3])}L${n(tri[i + 4])},${n(tri[i + 5])}Z`;
  }
  return d;
}

/** Polyline path. A non-finite point is skipped and breaks the line (the next point starts a new subpath). */
export function polyline(points: { x: number; y: number }[]): string {
  let d = '';
  let pen = false;
  for (const p of points) {
    if (!finite(p.x, p.y)) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${n(p.x)},${n(p.y)}`;
    pen = true;
  }
  return d;
}

let gradientCounter = 0;
export const nextId = (prefix: string) => `${prefix}${++gradientCounter}`;

export type Color = RGBA;
export { n as num };
