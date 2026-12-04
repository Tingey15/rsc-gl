import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebGL2Device } from '../webgl2';
import type { PipelineDescriptor, SurfaceCanvas } from '../types';

const COMPLETION_STATUS_KHR = 0x91b1;

/** A WebGL2 context stand-in that records every call. Constants get stable fake values. */
function mockGl(opts: { parallel?: boolean; complete?: () => boolean } = {}) {
  const calls: [string, unknown[]][] = [];
  const consts = new Map<string, number>();
  let created = 0;
  const special: Record<string, (...a: unknown[]) => unknown> = {
    getParameter: (p) => (p === gl.MAX_TEXTURE_SIZE ? 4096 : p === gl.MAX_SAMPLES ? 8 : 0),
    getExtension: (n) => (n === 'KHR_parallel_shader_compile' && opts.parallel ? { COMPLETION_STATUS_KHR } : null),
    getProgramParameter: (_p, pname) => (pname === COMPLETION_STATUS_KHR ? (opts.complete?.() ?? true) : true),
    getShaderParameter: () => true,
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
          calls.push([name, args]);
          if (special[name]) return special[name](...args);
          if (name.startsWith('create')) return { kind: name, n: ++created };
          return undefined;
        };
      },
    },
  );
  const named = (n: string) => calls.filter((c) => c[0] === n).map((c) => c[1]);
  return { gl, calls, named };
}

function device(opts: Parameters<typeof mockGl>[0] = {}) {
  const m = mockGl(opts);
  let attrs: WebGLContextAttributes | undefined;
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      width = 1;
      height = 1;
      getContext(_: string, a: WebGLContextAttributes) {
        attrs = a;
        return m.gl;
      }
      addEventListener() {}
    },
  );
  const d = new WebGL2Device();
  return { ...m, d, attrs: attrs! };
}

const desc = (over: Partial<PipelineDescriptor> = {}): PipelineDescriptor => ({
  label: 'test',
  shader: { glsl: { vertex: 'void main(){}', fragment: 'void main(){}' }, wgsl: '' },
  buffers: [{ name: 'quad', stepMode: 'vertex', stride: 8, attributes: [{ name: 'a_quad', location: 0, format: 'float32x2', offset: 0 }] }],
  uniforms: { fields: [{ name: 'value', type: 'vec4' }] },
  topology: 'triangle-strip',
  ...over,
});

const surfaceCanvas = () => ({ width: 1, height: 1, getContext: () => ({ clearRect() {}, drawImage() {} }) }) as unknown as SurfaceCanvas;

afterEach(() => vi.unstubAllGlobals());

describe('WebGL2 backend', () => {
  it('binds a 1x1 white texture for an empty texture slot', () => {
    const { d, gl, named } = device();
    const pipeline = d.createPipeline(desc({ textures: ['u_tex'] }));
    const quad = d.createBuffer({ usage: 'vertex', data: new Float32Array(8) });
    d.draw({ pipeline, uniforms: d.createUniforms(pipeline.descriptor.uniforms), vertexBuffers: { quad }, vertexCount: 4 });
    const white = named('texImage2D').find((a) => a[3] === 1 && a[4] === 1);
    expect(white).toBeDefined();
    expect([...(white![8] as Uint8Array)]).toEqual([255, 255, 255, 255]);
    const bound = named('bindTexture').filter((a) => a[0] === gl.TEXTURE_2D && a[1] !== null);
    expect(bound.length).toBeGreaterThan(0);
  });

  it('updates textures in place when the size is unchanged', () => {
    const { d, named } = device();
    const t = d.createTexture({ width: 4, height: 2, format: 'r8unorm' });
    expect(named('texImage2D')).toHaveLength(1);
    t.write(new Uint8Array(8));
    expect(named('texImage2D')).toHaveLength(1);
    expect(named('texSubImage2D')).toHaveLength(1);
    t.write(new Uint8Array(32), 8, 4);
    expect(named('texImage2D')).toHaveLength(2);
    t.writeRegion!(new Uint8Array(16), 0, 2, 8, 2);
    expect(named('texSubImage2D')[1].slice(0, 6)).toEqual([expect.anything(), 0, 0, 2, 8, 2]);
  });

  it('writeFromSource uploads the requested width and height', () => {
    const { d, named } = device();
    const t = d.createTexture({ width: 1, height: 1 });
    const source = {} as TexImageSource;
    t.writeFromSource(source, 30, 20);
    const alloc = named('texImage2D').at(-1)!;
    expect(alloc.slice(3, 6)).toEqual([30, 20, 0]);
    expect(alloc[8]).toBe(source);
    t.writeFromSource(source, 30, 20);
    const sub = named('texSubImage2D').at(-1)!;
    expect(sub.slice(2, 6)).toEqual([0, 0, 30, 20]);
    expect(t.width).toBe(30);
  });

  it('shares programs and defers link checks until the parallel compile completes', () => {
    let complete = false;
    const { d, gl, named } = device({ parallel: true, complete: () => complete });
    const a = d.createPipeline(desc({ label: 'a' }));
    d.createPipeline(desc({ label: 'b' }));
    expect(named('linkProgram')).toHaveLength(1);
    expect(d.stats.pipelinesCompiled).toBe(1);
    const linkChecks = () => named('getProgramParameter').filter((x) => x[1] === gl.LINK_STATUS).length;
    expect(linkChecks()).toBe(0);
    expect(named('getShaderParameter')).toHaveLength(0);
    const quad = d.createBuffer({ usage: 'vertex', data: new Float32Array(8) });
    const u = d.createUniforms(a.descriptor.uniforms);
    d.draw({ pipeline: a, uniforms: u, vertexBuffers: { quad }, vertexCount: 4 });
    expect(linkChecks()).toBe(0);
    complete = true;
    d.draw({ pipeline: a, uniforms: u, vertexBuffers: { quad }, vertexCount: 4 });
    d.draw({ pipeline: a, uniforms: u, vertexBuffers: { quad }, vertexCount: 4 });
    expect(linkChecks()).toBe(1);
  });

  it('keeps a vertex array per mark on a shared pipeline and drops it with its buffer', () => {
    const { d, named } = device();
    const p1 = d.createPipeline(desc());
    const p2 = d.createPipeline(desc());
    const b1 = d.createBuffer({ usage: 'vertex', data: new Float32Array(8) });
    const b2 = d.createBuffer({ usage: 'vertex', data: new Float32Array(8) });
    const u = d.createUniforms(p1.descriptor.uniforms);
    for (let i = 0; i < 3; i++) {
      d.draw({ pipeline: p1, uniforms: u, vertexBuffers: { quad: b1 }, vertexCount: 4 });
      d.draw({ pipeline: p2, uniforms: u, vertexBuffers: { quad: b2 }, vertexCount: 4 });
    }
    expect(named('createVertexArray')).toHaveLength(2);
    b1.destroy();
    expect(named('deleteVertexArray')).toHaveLength(1);
  });

  it('draws surfaces into an MSAA framebuffer and resolves only the chart region', () => {
    const { d, gl, named, attrs } = device();
    expect(attrs.antialias).toBe(false);
    expect(attrs.depth).toBe(false);
    const s = d.createSurface(surfaceCanvas());
    s.resize(300, 200);
    s.beginFrame().end();
    expect(named('renderbufferStorageMultisample')[0][1]).toBe(4);
    expect(named('blitFramebuffer')).toEqual([[0, 0, 300, 200, 0, 0, 300, 200, gl.COLOR_BUFFER_BIT, gl.NEAREST]]);
    expect(named('readPixels')).toHaveLength(0);
  });
});
