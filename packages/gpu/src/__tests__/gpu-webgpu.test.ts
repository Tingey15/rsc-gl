import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebGPUDevice } from '../webgpu';
import type { PipelineDescriptor, SurfaceCanvas } from '../types';

/* A recording stand-in for GPUDevice: enough of the API for surfaces, pipelines and passes. */
interface FakePass {
  desc: GPURenderPassDescriptor;
  cmds: [string, ...unknown[]][];
}

function fakeGpu() {
  const textures: { format: string; sampleCount?: number; destroyed: boolean }[] = [];
  const pipelines: GPURenderPipelineDescriptor[] = [];
  const passes: FakePass[] = [];
  const writes: { buffer: unknown; offset: number; bytes: Uint8Array }[] = [];
  const gpu = {
    limits: { maxTextureDimension2D: 8192, minUniformBufferOffsetAlignment: 256 },
    lost: new Promise(() => {}),
    queue: {
      writeBuffer(buffer: unknown, offset: number, data: ArrayBufferLike, dataOffset = 0, size?: number) {
        writes.push({ buffer, offset, bytes: new Uint8Array(data, dataOffset, size).slice() });
      },
      writeTexture() {},
      copyExternalImageToTexture() {},
      submit() {},
    },
    createBuffer: (d: GPUBufferDescriptor) => ({ ...d, destroy() {} }),
    createTexture(d: GPUTextureDescriptor) {
      const t = { format: d.format as string, sampleCount: d.sampleCount, destroyed: false, createView: () => ({ texture: t }), destroy: () => void (t.destroyed = true) };
      textures.push(t);
      return t;
    },
    createSampler: () => ({}),
    createShaderModule: (d: GPUShaderModuleDescriptor) => ({ code: d.code, getCompilationInfo: async () => ({ messages: [] }) }),
    createBindGroupLayout: (d: unknown) => d,
    createPipelineLayout: (d: unknown) => d,
    createRenderPipeline(d: GPURenderPipelineDescriptor) {
      pipelines.push(d);
      return { desc: d };
    },
    pushErrorScope() {},
    popErrorScope: async () => null,
    createBindGroup: (d: unknown) => d,
    createCommandEncoder: () => ({
      beginRenderPass(desc: GPURenderPassDescriptor) {
        const p: FakePass = { desc, cmds: [] };
        passes.push(p);
        const rec =
          (name: string) =>
          (...args: unknown[]) =>
            void p.cmds.push([name, ...args]);
        return {
          setPipeline: rec('setPipeline'),
          setBindGroup: rec('setBindGroup'),
          setVertexBuffer: rec('setVertexBuffer'),
          setIndexBuffer: rec('setIndexBuffer'),
          draw: rec('draw'),
          drawIndexed: rec('drawIndexed'),
          setViewport: rec('setViewport'),
          setScissorRect: rec('setScissorRect'),
          end() {},
        };
      },
      finish: () => ({}),
    }),
    addEventListener() {},
    destroy() {},
  };
  return { gpu, textures, pipelines, passes, writes };
}

const canvas = () =>
  ({
    width: 1,
    height: 1,
    getContext: () => ({ configure() {}, unconfigure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) }),
  }) as unknown as SurfaceCanvas;

const desc = (over: Partial<PipelineDescriptor> = {}): PipelineDescriptor => ({
  label: 'test',
  shader: { glsl: { vertex: '', fragment: '' }, wgsl: '/*UNIFORMS*/' },
  buffers: [{ name: 'quad', stepMode: 'vertex', stride: 8, attributes: [{ name: 'a_quad', location: 0, format: 'float32x2', offset: 0 }] }],
  uniforms: { fields: [{ name: 'value', type: 'vec4' }] },
  topology: 'triangle-strip',
  ...over,
});

function setup() {
  const f = fakeGpu();
  const device = new WebGPUDevice(f.gpu as unknown as GPUDevice);
  const quad = device.createBuffer({ usage: 'vertex', data: new Float32Array(8) });
  return { ...f, device, quad };
}

beforeEach(() => {
  vi.stubGlobal('navigator', { gpu: { getPreferredCanvasFormat: () => 'bgra8unorm' } });
  vi.stubGlobal('GPUBufferUsage', { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128 });
  vi.stubGlobal('GPUTextureUsage', { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 });
  vi.stubGlobal('GPUShaderStage', { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 });
  vi.stubGlobal('GPUMapMode', { READ: 1, WRITE: 2 });
});
afterEach(() => vi.unstubAllGlobals());

describe('WebGPU backend', () => {
  it('captures uniforms per draw: one block drawn twice in a pass keeps both values', () => {
    const { device, quad, passes, writes } = setup();
    const pipeline = device.createPipeline(desc());
    const u = device.createUniforms(pipeline.descriptor.uniforms);
    const surface = device.createSurface(canvas());
    surface.resize(100, 50);
    const pass = surface.beginFrame();
    u.set('value', [1, 0, 0, 0]);
    pass.draw({ pipeline, uniforms: u, vertexBuffers: { quad }, vertexCount: 4 });
    u.set('value', [2, 0, 0, 0]);
    pass.draw({ pipeline, uniforms: u, vertexBuffers: { quad }, vertexCount: 4 });
    pass.end();

    const binds = passes[0].cmds.filter((c) => c[0] === 'setBindGroup');
    expect(binds.map((c) => c[3])).toEqual([[0], [256]]);
    const upload = writes.find((w) => w.bytes.byteLength >= 256 + 16)!;
    expect(upload.offset).toBe(0);
    const f32 = new Float32Array(upload.bytes.buffer);
    expect(f32[0]).toBe(1);
    expect(f32[256 / 4]).toBe(2);
  });

  it('2D surfaces allocate no depth texture and their pipelines have no depth state', () => {
    const { device, quad, passes, pipelines } = setup();
    const pipeline = device.createPipeline(desc());
    const u = device.createUniforms(pipeline.descriptor.uniforms);
    const surface = device.createSurface(canvas());
    surface.resize(800, 400);
    const pass = surface.beginFrame();
    pass.draw({ pipeline, uniforms: u, vertexBuffers: { quad }, vertexCount: 4 });
    pass.end();
    expect(device.stats.depthTextures).toBe(0);
    expect(passes[0].desc.depthStencilAttachment).toBeUndefined();
    expect(pipelines.every((p) => p.depthStencil === undefined)).toBe(true);
    // Only the 4x MSAA color target (plus nothing else) for this chart.
    expect(device.stats.textureBytes).toBe(800 * 400 * 4 * 4);
  });

  it('allocates depth lazily when a depth pipeline draws, and 2D pipelines in that pass get a matching variant', () => {
    const { device, quad, passes, pipelines, textures } = setup();
    const flat = device.createPipeline(desc());
    const solid = device.createPipeline(desc({ depth: true }));
    const u = device.createUniforms(flat.descriptor.uniforms);
    const surface = device.createSurface(canvas());
    surface.resize(64, 64);
    const pass = surface.beginFrame();
    pass.draw({ pipeline: solid, uniforms: u, vertexBuffers: { quad }, vertexCount: 4 });
    pass.draw({ pipeline: flat, uniforms: u, vertexBuffers: { quad }, vertexCount: 4 });
    pass.end();
    expect(device.stats.depthTextures).toBe(1);
    expect(textures.filter((t) => t.format === 'depth24plus')).toHaveLength(1);
    expect(passes[0].desc.depthStencilAttachment).toBeDefined();
    // Every pipeline bound in a depth pass carries a depth state.
    const bound = passes[0].cmds.filter((c) => c[0] === 'setPipeline').map((c) => (c[1] as { desc: GPURenderPipelineDescriptor }).desc);
    expect(bound).toHaveLength(2);
    expect(bound.every((d) => d.depthStencil?.format === 'depth24plus')).toBe(true);
    // The 2D variant tests nothing and writes nothing.
    expect(bound[1].depthStencil).toMatchObject({ depthWriteEnabled: false, depthCompare: 'always' });
    // Variants: flat (no depth), solid (depth), flat (depth).
    expect(pipelines).toHaveLength(3);
    // Later frames keep the depth attachment (no re-allocation).
    const again = surface.beginFrame();
    again.draw({ pipeline: flat, uniforms: u, vertexBuffers: { quad }, vertexCount: 4 });
    again.end();
    expect(passes[1].desc.depthStencilAttachment).toBeDefined();
    expect(device.stats.depthTextures).toBe(1);
    surface.destroy();
    expect(device.stats.depthTextures).toBe(0);
    expect(device.stats.textures).toBe(0);
  });

  it('marks of one kind share a compiled pipeline', () => {
    const { device, pipelines } = setup();
    const refs = Array.from({ length: 24 }, (_, i) => device.createPipeline(desc({ label: `mark-${i}` })));
    expect(pipelines).toHaveLength(1);
    expect(device.stats.pipelineRequests).toBe(24);
    expect(device.stats.pipelinesCompiled).toBe(1);
    for (const r of refs) r.destroy();
    expect(device.getPipeline(desc())).toBeDefined();
    expect(device.stats.pipelinesCompiled).toBe(1);
  });

  it('binds the white fallback texture for an empty texture slot', () => {
    const { device, quad, passes } = setup();
    const pipeline = device.createPipeline(desc({ textures: ['u_tex'] }));
    const u = device.createUniforms(pipeline.descriptor.uniforms);
    const target = device.createRenderTarget(4, 4);
    const pass = target.beginPass();
    pass.draw({ pipeline, uniforms: u, vertexBuffers: { quad }, vertexCount: 4 });
    pass.end();
    const group = passes[0].cmds.find((c) => c[0] === 'setBindGroup')![2] as { entries: { binding: number; resource: unknown }[] };
    expect(group.entries.map((e) => e.binding)).toEqual([0, 1, 2]);
    expect(device.stats.depthTextures).toBe(0);
  });
});
