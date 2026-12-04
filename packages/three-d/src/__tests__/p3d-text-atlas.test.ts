import { describe, expect, it, vi } from 'vitest';
import type { GpuDevice } from '@rsc-gl/gpu';
import type { GlyphAtlas } from '@rsc-gl/core';
import { TextMark3D, type Frame3D } from '../marks3d';

describe('3D text atlas uploads', () => {
  it('re-uploads only when the atlas changes and keeps the texture while its size is unchanged', () => {
    const textures: { width: number; height: number; write: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> }[] = [];
    const device = {
      createPipeline: (d: unknown) => ({ descriptor: d, destroy() {} }),
      createUniforms: () => ({ set() {}, destroy() {} }),
      createBuffer: () => ({ write() {}, destroy() {} }),
      createTexture: vi.fn((d: { width: number; height: number }) => {
        const t = { width: d.width, height: d.height, write: vi.fn(), destroy: vi.fn() };
        textures.push(t);
        return t;
      }),
    } as unknown as GpuDevice;
    const glyph = { x: 0, y: 0, w: 4, h: 4 };
    const atlas = { version: 1, width: 64, height: 64, data: new Uint8Array(64 * 64), layout: () => [{ glyph, x: 0, y: 0, w: 4, h: 4 }] };
    const text = new TextMark3D(device, atlas as unknown as GlyphAtlas);
    text.set([{ text: 'a', pos: [0, 0, 0] }]);
    const pass = { draw: vi.fn(), setViewport() {}, setScissor() {}, end() {} };
    const frame = { now: 0, width: 100, height: 100, dpr: 1, viewProj: new Float32Array(16) } as unknown as Frame3D;
    text.draw(pass, frame);
    text.draw(pass, frame);
    expect(device.createTexture).toHaveBeenCalledTimes(1);
    expect(textures[0].write).not.toHaveBeenCalled();
    // New glyphs, same size: written into the same texture.
    atlas.version++;
    text.draw(pass, frame);
    expect(device.createTexture).toHaveBeenCalledTimes(1);
    expect(textures[0].write).toHaveBeenCalledTimes(1);
    // The atlas grew: a new texture of the new size.
    atlas.version++;
    atlas.height = 128;
    atlas.data = new Uint8Array(64 * 128);
    text.draw(pass, frame);
    expect(device.createTexture).toHaveBeenCalledTimes(2);
    expect(textures[0].destroy).toHaveBeenCalled();
    expect(textures[1].height).toBe(128);
  });
});
