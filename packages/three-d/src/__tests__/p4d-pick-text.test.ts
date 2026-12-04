import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GpuDevice } from '@rsc-gl/gpu';
import { WebGL2Device } from '@rsc-gl/gpu/webgl2';
import type { GlyphAtlas } from '@rsc-gl/core';
import { TextMark3D, type Frame3D } from '../marks3d';

/** A WebGL2 stand-in: records calls, fences signal when `signaled()` says so, PBO reads return `pixel`. */
function fakeGl(signaled: () => boolean, pixel: number[]) {
  const calls: string[] = [];
  const consts = new Map<string, number>();
  let created = 0;
  const special: Record<string, (...a: unknown[]) => unknown> = {
    getParameter: (p) => (p === gl.MAX_TEXTURE_SIZE ? 4096 : p === gl.MAX_SAMPLES ? 8 : 0),
    getExtension: () => null,
    getProgramParameter: () => true,
    getShaderParameter: () => true,
    isContextLost: () => false,
    fenceSync: () => ({ fence: ++created }),
    clientWaitSync: () => (signaled() ? gl.CONDITION_SATISFIED : gl.TIMEOUT_EXPIRED),
    getBufferSubData: (_t, _o, out) => (out as Uint8Array).set(pixel),
  };
  const gl: Record<string, any> = new Proxy(
    {},
    {
      get(_, name) {
        if (typeof name !== 'string') return undefined;
        if (/^[A-Z0-9_]+$/.test(name)) {
          if (!consts.has(name)) consts.set(name, 0x1000 + consts.size);
          return consts.get(name);
        }
        return (...args: unknown[]) => {
          calls.push(name);
          if (special[name]) return special[name](...args);
          if (name.startsWith('create')) return { kind: name, n: ++created };
          return undefined;
        };
      },
    },
  );
  return { gl, calls };
}

afterEach(() => vi.unstubAllGlobals());

describe('WebGL2 picking through a pixel-pack buffer', () => {
  it('queues the read without stalling and resolves on a later frame, once the fence has passed', async () => {
    let gpuDone = false;
    const { gl, calls } = fakeGl(() => gpuDone, [3, 2, 1, 255]);
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        width = 1;
        height = 1;
        getContext() {
          return gl;
        }
        addEventListener() {}
      },
    );
    const frames: (() => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb));
    const runFrame = () => frames.splice(0).forEach((f) => f());
    const device = new WebGL2Device();
    const target = device.createRenderTarget(10, 10);
    let result: Uint8Array | null = null;
    const p = target.readPixel(4, 5).then((px) => (result = px));
    // The copy goes into a PBO (readPixels with an offset), behind a fence; nothing is read back yet.
    expect(calls).toContain('readPixels');
    expect(calls).toContain('fenceSync');
    expect(calls).not.toContain('getBufferSubData');
    await Promise.resolve();
    expect(result).toBeNull();
    // The GPU has not passed the fence on the next frame: still waiting, no blocking wait.
    runFrame();
    await Promise.resolve();
    expect(result).toBeNull();
    gpuDone = true;
    runFrame();
    await p;
    expect([...result!]).toEqual([3, 2, 1, 255]);
    expect(calls).toContain('deleteSync');
    // The PBO is reused by the next read.
    const before = calls.filter((c) => c === 'createBuffer').length;
    const q = target.readPixel(0, 0);
    runFrame();
    await q;
    expect(calls.filter((c) => c === 'createBuffer').length).toBe(before);
  });
});

describe('3D text atlas uploads', () => {
  const pass = { draw: vi.fn(), setViewport() {}, setScissor() {}, end() {} };
  const frame = { now: 0, width: 100, height: 100, dpr: 1, viewProj: new Float32Array(16) } as unknown as Frame3D;

  function setup(maxTextureSize = 2048) {
    const textures: { width: number; height: number; write: ReturnType<typeof vi.fn>; writeRegion: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> }[] = [];
    const device = {
      limits: { maxTextureSize, maxInstances: 1e6 },
      createPipeline: (d: unknown) => ({ descriptor: d, destroy() {} }),
      createUniforms: () => ({ set() {}, destroy() {} }),
      createBuffer: () => ({ write() {}, destroy() {} }),
      createTexture: vi.fn((d: { width: number; height: number }) => {
        const t = { width: d.width, height: d.height, write: vi.fn(), writeRegion: vi.fn(), destroy: vi.fn() };
        textures.push(t);
        return t;
      }),
    } as unknown as GpuDevice;
    const glyph = { x: 0, y: 0, w: 4, h: 4 };
    let layouts = 0;
    const atlas = {
      version: 1,
      sizeVersion: 0,
      evictions: 0,
      maxSize: 4096,
      width: 64,
      height: 64,
      data: new Uint8Array(64 * 64),
      band: { y: 16, height: 8 } as { y: number; height: number } | null,
      changedRows(since: number) {
        return since >= this.version ? null : this.band;
      },
      layout: () => {
        layouts++;
        return [{ glyph, x: 0, y: 0, w: 4, h: 4 }];
      },
    };
    const text = new TextMark3D(device, atlas as unknown as GlyphAtlas);
    return { device, textures, atlas, text, layouts: () => layouts };
  }

  it("caps the atlas at the device's texture size", () => {
    expect(setup(2048).atlas.maxSize).toBe(2048);
    expect(setup(8192).atlas.maxSize).toBe(4096);
  });

  it('uploads only the changed rows while the atlas size is unchanged', () => {
    const { device, textures, atlas, text } = setup();
    text.set([{ text: 'a', pos: [0, 0, 0] }]);
    text.draw(pass, frame);
    expect(device.createTexture).toHaveBeenCalledTimes(1);
    atlas.version++;
    atlas.data.fill(7, 16 * 64, 24 * 64);
    text.draw(pass, frame);
    expect(device.createTexture).toHaveBeenCalledTimes(1);
    expect(textures[0].write).not.toHaveBeenCalled();
    expect(textures[0].writeRegion).toHaveBeenCalledTimes(1);
    const [data, x, y, w, h] = textures[0].writeRegion.mock.calls[0];
    expect([x, y, w, h]).toEqual([0, 16, 64, 8]);
    expect((data as Uint8Array).length).toBe(64 * 8);
    expect((data as Uint8Array)[0]).toBe(7);
    // Nothing new: no upload.
    text.draw(pass, frame);
    expect(textures[0].writeRegion).toHaveBeenCalledTimes(1);
    // Re-allocated (sizeVersion): a new texture.
    atlas.version++;
    atlas.sizeVersion++;
    atlas.height = 128;
    atlas.data = new Uint8Array(64 * 128);
    text.draw(pass, frame);
    expect(device.createTexture).toHaveBeenCalledTimes(2);
    expect(textures[0].destroy).toHaveBeenCalled();
    expect(textures[1].height).toBe(128);
  });

  it('lays the labels out again when glyphs were evicted', () => {
    const { atlas, text, layouts } = setup();
    text.set([{ text: 'a', pos: [0, 0, 0] }, { text: 'b', pos: [1, 0, 0] }]);
    text.draw(pass, frame);
    expect(layouts()).toBe(2);
    atlas.evictions++;
    text.draw(pass, frame);
    expect(layouts()).toBe(4);
    text.draw(pass, frame);
    expect(layouts()).toBe(4);
  });
});
