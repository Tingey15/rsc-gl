/**
 * Signed-distance-field glyph atlas. Glyphs are rasterized with Canvas2D at a
 * fixed size, converted to an SDF with a Euclidean distance transform
 * (Felzenszwalb & Huttenlocher), and shelf-packed into a single-channel
 * texture. SDF text stays crisp at any scale and can be depth tested in 3D.
 */
const INF = 1e20;

function edt1d(grid: Float64Array, offset: number, stride: number, length: number, f: Float64Array, v: Uint16Array, z: Float64Array): void {
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 0; q < length; q++) f[q] = grid[offset + q * stride];
  let k = 0;
  for (let q = 1; q < length; q++) {
    let s: number;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < length; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    grid[offset + q * stride] = f[r] + (q - r) * (q - r);
  }
}

function edt(grid: Float64Array, w: number, h: number): void {
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const v = new Uint16Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) edt1d(grid, x, w, h, f, v, z);
  for (let y = 0; y < h; y++) edt1d(grid, y * w, 1, w, f, v, z);
}

export interface Glyph {
  /** Atlas rect (px). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Advance width at atlas font size. */
  advance: number;
}

/** A shelf of glyphs (all glyphs share one height, so shelves are fixed slots). */
interface Row {
  y: number;
  /** Next free x. */
  x: number;
  glyphs: string[];
  /** `tick` of the last `ensure` / `layout` that used one of its glyphs (LRU). */
  used: number;
  /** `version` that last wrote it. */
  written: number;
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Glyphs are rasterized on a small canvas: a DOM canvas on the page, an `OffscreenCanvas`
 * in workers (no `document`).
 */
function scratchContext(width: number, height: number): Ctx2D {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c.getContext('2d', { willReadFrequently: true })!;
  }
  return new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
}

/**
 * Shelf-packed SDF glyph atlas (single channel, `width` x `height` texels in `data`).
 *
 * The atlas doubles its height as glyphs are added, up to `maxSize` (pass the device's
 * `limits.maxTextureSize`); after that the least recently used shelves are evicted and
 * reused. For texture uploads:
 * - `sizeVersion` changes when the atlas grows: re-create the texture at the new size;
 * - otherwise `changedRows(lastVersion)` gives the band of rows written since a `version`
 *   you uploaded, to update just that region (`GpuTexture.writeRegion`);
 * - `evictions` changes when glyphs were evicted: glyph rects laid out before may now
 *   hold other glyphs, so lay text out again.
 */
export class GlyphAtlas {
  readonly fontSize = 40;
  readonly buffer = 6;
  readonly radius = 10;
  readonly cutoff = 0.25;
  width = 1024;
  height = 256;
  data: Uint8Array;
  /** Increments whenever glyph texels change. */
  version = 0;
  /** Increments whenever `width` / `height` (and `data`) are re-allocated. */
  sizeVersion = 0;
  /** Number of shelves evicted so far (see the class notes). */
  evictions = 0;
  private glyphs = new Map<string, Glyph>();
  private glyphRow = new Map<string, Row>();
  private rows: Row[] = [];
  private current: Row | null = null;
  private nextY = 0;
  private tick = 0;
  /** `version` at the last re-allocation. */
  private resizedAt = 0;
  private ctx: Ctx2D;

  /**
   * @param maxSize Largest texture edge the atlas may grow to (default 4096, which every
   * WebGPU and nearly every WebGL2 device supports); lower it to the device's limit if needed.
   */
  constructor(
    private readonly fontFamily = 'Inter, system-ui, sans-serif',
    private readonly fontWeight = '500',
    public maxSize = 4096,
  ) {
    this.width = Math.min(this.width, maxSize);
    this.height = Math.min(this.height, maxSize);
    this.data = new Uint8Array(this.width * this.height);
    const size = this.fontSize + this.buffer * 2;
    this.ctx = scratchContext(size * 2, size);
    this.ctx.font = `${fontWeight} ${this.fontSize}px ${fontFamily}`;
    this.ctx.textBaseline = 'alphabetic';
    this.ctx.fillStyle = '#000';
  }

  /** Height of every glyph cell (px). */
  private get cellHeight(): number {
    return this.fontSize + this.buffer * 2;
  }

  get(ch: string): Glyph | undefined {
    return this.glyphs.get(ch);
  }

  /** Ensures every character of `text` is in the atlas. Returns true if the atlas changed. */
  ensure(text: string): boolean {
    const tick = ++this.tick;
    // Mark what this text uses first, so adding its missing glyphs never evicts the others.
    for (const ch of text) {
      const row = this.glyphRow.get(ch);
      if (row) row.used = tick;
    }
    let changed = false;
    for (const ch of text) if (!this.glyphs.has(ch)) changed = this.add(ch) || changed;
    if (changed) this.version++;
    return changed;
  }

  /**
   * Band of texel rows written since `since` (an earlier `version`), or null when nothing
   * changed. Covers the whole atlas when it was re-allocated since.
   */
  changedRows(since: number): { y: number; height: number } | null {
    if (since >= this.version) return null;
    if (since < this.resizedAt) return { y: 0, height: this.height };
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const r of this.rows)
      if (r.written > since) {
        y0 = Math.min(y0, r.y);
        y1 = Math.max(y1, r.y + this.cellHeight);
      }
    return y0 < y1 ? { y: y0, height: Math.min(this.height, y1) - y0 } : null;
  }

  private add(ch: string): boolean {
    const { ctx, buffer: b, fontSize } = this;
    const advance = ctx.measureText(ch).width;
    const w = Math.min(this.width, Math.max(1, Math.ceil(advance)) + b * 2);
    const h = this.cellHeight;
    ctx.clearRect(0, 0, w, h);
    ctx.fillText(ch, b, b + fontSize * 0.8);
    const img = ctx.getImageData(0, 0, w, h).data;
    const outer = new Float64Array(w * h);
    const inner = new Float64Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const a = img[i * 4 + 3] / 255;
      if (a === 0) {
        outer[i] = INF;
        inner[i] = 0;
      } else if (a === 1) {
        outer[i] = 0;
        inner[i] = INF;
      } else {
        const d = 0.5 - a;
        outer[i] = d > 0 ? d * d : 0;
        inner[i] = d < 0 ? d * d : 0;
      }
    }
    edt(outer, w, h);
    edt(inner, w, h);
    const row = this.rowFor(w);
    if (!row) return false;
    const x0 = row.x;
    const y0 = row.y;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const d = Math.sqrt(outer[i]) - Math.sqrt(inner[i]);
        this.data[(y0 + y) * this.width + x0 + x] = Math.max(0, Math.min(255, Math.round(255 - 255 * (d / this.radius + this.cutoff))));
      }
    this.glyphs.set(ch, { x: x0, y: y0, w, h, advance });
    this.glyphRow.set(ch, row);
    row.glyphs.push(ch);
    row.x += w + 1;
    row.used = this.tick;
    row.written = this.version + 1;
    return true;
  }

  /** A shelf with room for a glyph `w` wide: the current one, a new one, a grown atlas, or an evicted shelf. */
  private rowFor(w: number): Row | null {
    const cur = this.current;
    if (cur && cur.x + w <= this.width) return cur;
    const h = this.cellHeight;
    if (this.nextY + h > this.height) this.grow();
    let row: Row | undefined;
    if (this.nextY + h <= this.height) {
      row = { y: this.nextY, x: 0, glyphs: [], used: this.tick, written: 0 };
      this.rows.push(row);
      this.nextY += h + 1;
    } else {
      // Full at the largest size: reuse the least recently used shelf.
      row = this.rows.reduce<Row | undefined>((best, r) => (r !== cur && (!best || r.used < best.used) ? r : best), undefined) ?? cur ?? undefined;
      if (!row) return null;
      for (const ch of row.glyphs) {
        this.glyphs.delete(ch);
        this.glyphRow.delete(ch);
      }
      row.glyphs = [];
      row.x = 0;
      this.data.fill(0, row.y * this.width, Math.min(this.height, row.y + h) * this.width);
      this.evictions++;
    }
    this.current = row;
    return row;
  }

  private grow(): void {
    const next = Math.min(this.maxSize, this.height * 2);
    if (next <= this.height) return;
    const data = new Uint8Array(this.width * next);
    data.set(this.data);
    this.data = data;
    this.height = next;
    this.sizeVersion++;
    this.resizedAt = this.version + 1;
  }

  /**
   * Lays out a string: returns glyph quads in px at `size` relative to the
   * anchor, aligned horizontally and centered vertically.
   */
  layout(text: string, size: number, align: 'left' | 'center' | 'right' = 'center'): { glyph: Glyph; x: number; y: number; w: number; h: number }[] {
    this.ensure(text);
    const k = size / this.fontSize;
    const total = [...text].reduce((a, ch) => a + (this.glyphs.get(ch)?.advance ?? 0), 0) * k;
    let pen = align === 'center' ? -total / 2 : align === 'right' ? -total : 0;
    const out: { glyph: Glyph; x: number; y: number; w: number; h: number }[] = [];
    for (const ch of text) {
      // Missing only when one string holds more distinct glyphs than the atlas can.
      const g = this.glyphs.get(ch);
      if (!g) continue;
      out.push({ glyph: g, x: pen - this.buffer * k, y: -(this.fontSize * 0.5 + this.buffer) * k, w: g.w * k, h: g.h * k });
      pen += g.advance * k;
    }
    return out;
  }
}
