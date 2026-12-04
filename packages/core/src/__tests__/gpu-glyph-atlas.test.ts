import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlyphAtlas } from '../text/glyph-atlas';

/** Workers have no `document`: the atlas must rasterize on an OffscreenCanvas. */
class FakeOffscreenCanvas {
  static created = 0;
  constructor(
    public width: number,
    public height: number,
  ) {
    FakeOffscreenCanvas.created++;
  }
  getContext() {
    return {
      font: '',
      textBaseline: '',
      fillStyle: '',
      measureText: () => ({ width: 40 }),
      clearRect() {},
      fillText() {},
      getImageData(_x: number, _y: number, w: number, h: number) {
        const data = new Uint8ClampedArray(w * h * 4);
        // A filled square in the middle of the cell.
        for (let y = 15; y < 35; y++) for (let x = 15; x < Math.min(w, 35); x++) data[(y * w + x) * 4 + 3] = 255;
        return { data };
      },
    };
  }
}

beforeEach(() => vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas));
afterEach(() => vi.unstubAllGlobals());

const cjk = (i: number) => String.fromCodePoint(0x4e00 + i);

describe('glyph atlas', () => {
  it('uses an OffscreenCanvas without a document', () => {
    FakeOffscreenCanvas.created = 0;
    new GlyphAtlas();
    expect(FakeOffscreenCanvas.created).toBe(1);
  });

  it('5,000 unique CJK glyphs stay within the texture size limit', () => {
    const atlas = new GlyphAtlas(undefined, undefined, 4096);
    let sizeVersion = atlas.sizeVersion;
    let grew = 0;
    for (let i = 0; i < 5000; i++) {
      const quads = atlas.layout(cjk(i), 12);
      expect(quads).toHaveLength(1);
      const g = quads[0].glyph;
      expect(g.x + g.w).toBeLessThanOrEqual(atlas.width);
      expect(g.y + g.h).toBeLessThanOrEqual(atlas.height);
      if (atlas.sizeVersion !== sizeVersion) {
        grew++;
        sizeVersion = atlas.sizeVersion;
      }
    }
    expect(atlas.height).toBeLessThanOrEqual(4096);
    expect(atlas.width).toBeLessThanOrEqual(4096);
    expect(atlas.data.length).toBe(atlas.width * atlas.height);
    expect(grew).toBe(4); // 256 -> 512 -> 1024 -> 2048 -> 4096
    expect(atlas.evictions).toBeGreaterThan(0);
    // The most recent glyphs are all present, in distinct cells.
    const recent = Array.from({ length: 50 }, (_, i) => atlas.get(cjk(4999 - i))!);
    expect(recent.every(Boolean)).toBe(true);
    expect(new Set(recent.map((g) => `${g.x},${g.y}`)).size).toBe(50);
  });

  it('evicts the least recently used shelf and keeps glyphs in use', () => {
    const atlas = new GlyphAtlas(undefined, undefined, 256);
    atlas.ensure('A');
    let i = 0;
    // Fill the atlas while touching 'A' each time: its shelf is never the least recently used.
    while (atlas.evictions < 3) {
      atlas.ensure(`A${cjk(i++)}`);
      expect(atlas.get('A')).toBeDefined();
    }
    expect(atlas.height).toBe(256);
    expect(atlas.width).toBe(256);
    // Shelf 0 (with 'A') stays; the oldest other shelf went first.
    expect(atlas.get(cjk(0))).toBeDefined();
    expect(atlas.get(cjk(3))).toBeUndefined();
  });

  it('reports the rows written since an uploaded version', () => {
    const atlas = new GlyphAtlas(undefined, undefined, 4096);
    atlas.ensure('abc');
    const uploaded = atlas.version;
    const size = atlas.sizeVersion;
    expect(atlas.changedRows(uploaded)).toBeNull();
    // Enough glyphs to start a new shelf, not enough to grow.
    for (let i = 0; i < 25; i++) atlas.ensure(cjk(i));
    expect(atlas.sizeVersion).toBe(size);
    const band = atlas.changedRows(uploaded)!;
    expect(band.y).toBe(0);
    expect(band.height).toBeGreaterThan(52);
    expect(band.height).toBeLessThan(atlas.height);
    // After a growth the whole atlas must be uploaded again.
    const before = atlas.version;
    for (let i = 25; i < 400; i++) atlas.ensure(cjk(i));
    expect(atlas.sizeVersion).toBeGreaterThan(size);
    expect(atlas.changedRows(before)).toEqual({ y: 0, height: atlas.height });
  });
});
