import { emptyStats, PipelineCache, type PipelineRef } from '../pipeline-cache';
import { prepareWgsl } from '../shader-prelude';
import { packLayout, UniformData } from '../uniforms';
import type {
  SurfaceCanvas,
  BufferDescriptor,
  DeviceOptions,
  DeviceStats,
  DrawCall,
  FrameOptions,
  GpuBackend,
  GpuBuffer,
  GpuDevice,
  GpuPipeline,
  GpuRenderTarget,
  GpuSurface,
  ComputeDescriptor,
  GpuTexture,
  GpuUniforms,
  PipelineDescriptor,
  Rect,
  RenderPass,
  TextureDescriptor,
  UniformLayout,
  VertexFormat,
} from '../types';

let nextId = 1;

const FORMAT: Record<VertexFormat, GPUVertexFormat> = {
  float32: 'float32',
  float32x2: 'float32x2',
  float32x3: 'float32x3',
  float32x4: 'float32x4',
  unorm8x4: 'unorm8x4',
  uint32: 'uint32',
};

const DEPTH_FORMAT: GPUTextureFormat = 'depth24plus';

const align4 = (n: number) => Math.ceil(n / 4) * 4;

function usageFlags(usage: BufferDescriptor['usage']): number {
  const base = GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  if (usage === 'index') return base | GPUBufferUsage.INDEX;
  if (usage === 'uniform') return base | GPUBufferUsage.UNIFORM;
  return base | GPUBufferUsage.VERTEX;
}

/** writeBuffer requires 4-byte multiples; pad odd-sized views. */
function padded(data: ArrayBufferView): ArrayBufferView {
  if (data.byteLength % 4 === 0) return data;
  const out = new Uint8Array(align4(data.byteLength));
  out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  return out;
}

class WGBuffer implements GpuBuffer {
  readonly id = nextId++;
  version = 0;
  handle: GPUBuffer;
  byteLength: number;

  constructor(private readonly device: WebGPUDevice, readonly usage: BufferDescriptor['usage'], desc: BufferDescriptor) {
    this.byteLength = align4(Math.max(4, desc.data?.byteLength ?? desc.byteLength ?? 4));
    this.handle = device.gpu.createBuffer({ label: desc.label, size: this.byteLength, usage: usageFlags(usage) });
    if (desc.data) this.write(desc.data);
  }

  write(data: ArrayBufferView, byteOffset = 0): void {
    const view = padded(data);
    const end = byteOffset + view.byteLength;
    if (end > this.byteLength) this.grow(align4(Math.max(end, Math.ceil(this.byteLength * 1.5))), byteOffset > 0);
    this.device.gpu.queue.writeBuffer(this.handle, byteOffset, view.buffer, view.byteOffset, view.byteLength);
  }

  private grow(size: number, preserve: boolean): void {
    const gpu = this.device.gpu;
    const next = gpu.createBuffer({ size, usage: usageFlags(this.usage) });
    if (preserve) {
      const enc = gpu.createCommandEncoder();
      enc.copyBufferToBuffer(this.handle, 0, next, 0, this.byteLength);
      gpu.queue.submit([enc.finish()]);
    }
    this.handle.destroy();
    this.handle = next;
    this.byteLength = size;
    this.version++;
  }

  destroy(): void {
    this.handle.destroy();
  }
}

class WGTexture implements GpuTexture {
  readonly id = nextId++;
  version = 0;
  handle!: GPUTexture;
  view!: GPUTextureView;
  readonly sampler: GPUSampler;
  width: number;
  height: number;
  private readonly format: GPUTextureFormat;

  constructor(private readonly device: WebGPUDevice, desc: TextureDescriptor) {
    this.width = desc.width;
    this.height = desc.height;
    this.format = desc.format ?? 'rgba8unorm';
    const filter: GPUFilterMode = desc.filter === 'nearest' ? 'nearest' : 'linear';
    this.sampler = device.gpu.createSampler({ magFilter: filter, minFilter: filter, addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.allocate(desc.width, desc.height);
    if (desc.data) this.write(desc.data);
  }

  private get bpp(): number {
    return this.format === 'r8unorm' ? 1 : 4;
  }

  private allocate(width: number, height: number): void {
    if (this.handle) this.device.freeTexture(this.handle);
    this.handle = this.device.allocTexture(
      {
        size: [Math.max(1, width), Math.max(1, height)],
        format: this.format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      },
      this.bpp,
    );
    this.view = this.handle.createView();
    this.width = width;
    this.height = height;
    this.version++;
  }

  write(data: Uint8Array | Uint8ClampedArray, width = this.width, height = this.height): void {
    if (width !== this.width || height !== this.height) this.allocate(width, height);
    this.device.gpu.queue.writeTexture({ texture: this.handle }, data as Uint8Array<ArrayBuffer>, { bytesPerRow: width * this.bpp, rowsPerImage: height }, [width, height]);
  }

  writeRegion(data: Uint8Array | Uint8ClampedArray, x: number, y: number, width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.device.gpu.queue.writeTexture({ texture: this.handle, origin: [x, y] }, data as Uint8Array<ArrayBuffer>, { bytesPerRow: width * this.bpp, rowsPerImage: height }, [width, height]);
  }

  writeFromSource(source: TexImageSource, width: number, height: number): void {
    if (width !== this.width || height !== this.height) this.allocate(width, height);
    this.device.gpu.queue.copyExternalImageToTexture(
      { source: source as GPUCopyExternalImageSource },
      { texture: this.handle, premultipliedAlpha: true },
      [width, height],
    );
  }

  destroy(): void {
    this.device.freeTexture(this.handle);
  }
}

/**
 * Uniform values live on the CPU; each draw copies them into its pass' slice of the
 * device's uniform ring and binds that slice with a dynamic offset. One block can thus be
 * drawn several times in a pass with different values (the last write no longer wins).
 */
class WGUniforms implements GpuUniforms {
  readonly id = nextId++;
  readonly cpu: UniformData;

  constructor(readonly layout: UniformLayout) {
    this.cpu = new UniformData(layout);
  }

  set(name: string, value: number | ArrayLike<number>): this {
    this.cpu.set(name, value);
    return this;
  }

  /** Values are captured at draw time; nothing to push. */
  flush(): void {}

  destroy(): void {}
}

/**
 * A compiled pipeline. 2D pipelines are built without a depth-stencil state, so 2D
 * surfaces need no depth attachment. When such a pipeline is drawn into a pass that has
 * one (a 3D chart's overlay), a variant with a pass-through depth state is compiled on
 * demand: a pipeline must match the pass' attachments.
 */
class WGPipeline {
  readonly id = nextId++;
  readonly bindGroupLayout: GPUBindGroupLayout;
  /** Bind groups by uniform ring version + textures, least recently used first. */
  readonly bindGroups = new Map<string, GPUBindGroup>();
  readonly uniformBytes: number;
  private readonly layout: GPUPipelineLayout;
  private readonly module: GPUShaderModule;
  /** [without depth attachment, with depth attachment] */
  private readonly variants: (GPURenderPipeline | undefined)[] = [undefined, undefined];

  constructor(private readonly device: WebGPUDevice, readonly descriptor: PipelineDescriptor) {
    const gpu = device.gpu;
    const code = prepareWgsl(descriptor.shader.wgsl, descriptor);
    this.module = gpu.createShaderModule({ label: descriptor.label, code });
    this.module
      .getCompilationInfo?.()
      .then((info) => {
        for (const m of info.messages) {
          if (m.type === 'error') console.error(`[gpu] WGSL ${descriptor.label ?? ''}:${m.lineNum}:${m.linePos} ${m.message}`);
        }
      })
      // Rejects when the device is lost while compiling; the engine reports and handles the loss.
      .catch(() => {});
    this.uniformBytes = packLayout(descriptor.uniforms).byteLength;
    const entries: GPUBindGroupLayoutEntry[] = [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: this.uniformBytes } },
    ];
    (descriptor.textures ?? []).forEach((_, i) => {
      entries.push({ binding: 1 + i * 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } });
      entries.push({ binding: 2 + i * 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } });
    });
    this.bindGroupLayout = gpu.createBindGroupLayout({ entries });
    this.layout = gpu.createPipelineLayout({ bindGroupLayouts: [this.bindGroupLayout] });
    // Compile the variant this pipeline is normally drawn with now, so errors surface early.
    this.handle(!!descriptor.depth);
  }

  /**
   * The render pipeline for a pass with (`depthPass`) or without a depth attachment.
   * Built synchronously: marks create pipelines on their first draw and passes encode
   * synchronously, so `createRenderPipelineAsync` would mean skipping frames (breaking
   * one-shot exports) or compiling twice. `createRenderPipeline` does not block the
   * page's thread anyway (the browser compiles in its GPU process).
   */
  handle(depthPass: boolean): GPURenderPipeline {
    const i = depthPass || this.descriptor.depth ? 1 : 0;
    return (this.variants[i] ??= this.build(i === 1));
  }

  private build(withDepth: boolean): GPURenderPipeline {
    const { device, descriptor } = this;
    const gpu = device.gpu;
    const blend = descriptor.blend ?? 'alpha';
    const blendState: GPUBlendState | undefined =
      blend === 'none'
        ? undefined
        : blend === 'additive'
          ? { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } }
          : {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
            };
    const topology = descriptor.topology ?? 'triangle-list';
    device.stats.pipelinesCompiled++;
    gpu.pushErrorScope('validation');
    const handle = gpu.createRenderPipeline({
      label: descriptor.label,
      layout: this.layout,
      vertex: {
        module: this.module,
        entryPoint: descriptor.shader.vertexEntry ?? 'vs_main',
        buffers: descriptor.buffers.map((b) => ({
          arrayStride: b.stride,
          stepMode: b.stepMode,
          attributes: b.attributes.map((a) => ({ shaderLocation: a.location, format: FORMAT[a.format], offset: a.offset })),
        })),
      },
      fragment: {
        module: this.module,
        entryPoint: descriptor.shader.fragmentEntry ?? 'fs_main',
        targets: [{ format: descriptor.offscreen ? 'rgba8unorm' : device.format, blend: blendState }],
      },
      primitive: { topology, cullMode: descriptor.cullBackFaces ? 'back' : 'none', frontFace: 'ccw' },
      depthStencil: withDepth
        ? { format: DEPTH_FORMAT, depthWriteEnabled: !!descriptor.depth, depthCompare: descriptor.depth ? 'less' : 'always' }
        : undefined,
      multisample: { count: descriptor.offscreen ? 1 : device.sampleCount },
    });
    gpu
      .popErrorScope()
      .then((err) => {
        if (err) console.error(`[gpu] pipeline "${descriptor.label ?? ''}" is invalid: ${err.message}`);
      })
      // Rejects when the device is lost; the engine reports and handles the loss.
      .catch(() => {});
    return handle;
  }

  /** Bind group for the uniform ring (dynamic offset) and `textures`, cached (LRU). */
  bindGroup(textures: (WGTexture | undefined)[]): GPUBindGroup {
    const device = this.device;
    const ring = device.uniformRing();
    let key = `${ring.version}`;
    for (const t of textures) key += `|${t ? `${t.id}.${t.version}` : 'x'}`;
    let group = this.bindGroups.get(key);
    if (group) {
      this.bindGroups.delete(key);
      this.bindGroups.set(key, group);
      return group;
    }
    const entries: GPUBindGroupEntry[] = [{ binding: 0, resource: { buffer: ring.buffer, offset: 0, size: this.uniformBytes } }];
    textures.forEach((t, i) => {
      const tex = t ?? device.fallbackTexture();
      entries.push({ binding: 1 + i * 2, resource: tex.view });
      entries.push({ binding: 2 + i * 2, resource: tex.sampler });
    });
    group = device.gpu.createBindGroup({ layout: this.bindGroupLayout, entries });
    if (this.bindGroups.size >= 64) this.bindGroups.delete(this.bindGroups.keys().next().value!);
    this.bindGroups.set(key, group);
    return group;
  }

  destroy(): void {
    this.bindGroups.clear();
  }
}

/** What a render pass draws into: a canvas surface or an offscreen render target. */
interface PassTarget {
  readonly width: number;
  readonly height: number;
  /** Set once a depth pipeline drew here; later passes attach depth too. */
  depthUsed: boolean;
  colorAttachment(clear: GPUColor): GPURenderPassColorAttachment;
  /** The depth attachment, allocated on first use. */
  depthView(): GPUTextureView;
}

class WGSurface implements GpuSurface, PassTarget {
  width = 1;
  height = 1;
  depthUsed = false;
  private readonly context: GPUCanvasContext;
  private msaa: GPUTexture | null = null;
  private depth: GPUTexture | null = null;
  private allocated = false;

  constructor(private readonly device: WebGPUDevice, readonly canvas: SurfaceCanvas) {
    const ctx = canvas.getContext('webgpu') as GPUCanvasContext | null;
    if (!ctx) throw new Error('[gpu] could not acquire WebGPU canvas context');
    this.context = ctx;
    ctx.configure({ device: device.gpu, format: device.format, alphaMode: 'premultiplied' });
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height && this.allocated) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.release();
    this.allocated = true;
    const count = this.device.sampleCount;
    this.msaa = count > 1 ? this.device.allocTexture({ size: [w, h], format: this.device.format, sampleCount: count, usage: GPUTextureUsage.RENDER_ATTACHMENT }, 4) : null;
  }

  private release(): void {
    if (this.msaa) this.device.freeTexture(this.msaa);
    if (this.depth) this.device.freeTexture(this.depth);
    this.msaa = null;
    this.depth = null;
  }

  colorAttachment(clear: GPUColor): GPURenderPassColorAttachment {
    const target = this.context.getCurrentTexture().createView();
    return this.msaa
      ? { view: this.msaa.createView(), resolveTarget: target, loadOp: 'clear', storeOp: 'discard', clearValue: clear }
      : { view: target, loadOp: 'clear', storeOp: 'store', clearValue: clear };
  }

  depthView(): GPUTextureView {
    this.depth ??= this.device.allocTexture(
      { size: [this.width, this.height], format: DEPTH_FORMAT, sampleCount: this.device.sampleCount, usage: GPUTextureUsage.RENDER_ATTACHMENT },
      4,
      true,
    );
    return this.depth.createView();
  }

  beginFrame(options?: FrameOptions): RenderPass {
    if (!this.allocated) this.resize(this.width, this.height);
    return new WGRenderPass(this.device, this, options);
  }

  destroy(): void {
    this.release();
    this.context.unconfigure();
  }
}

type PassCommand =
  | { kind: 'viewport' | 'scissor'; x: number; y: number; w: number; h: number }
  | {
      kind: 'draw';
      pipeline: WGPipeline;
      uniformOffset: number;
      textures: (WGTexture | undefined)[];
      buffers: { handle: GPUBuffer; offset: number }[];
      index: GPUBuffer | null;
      count: number;
      instances: number;
      first: number;
    };

/**
 * Records a pass and encodes it in `end`: only then is it known whether any pipeline
 * needs depth (the attachment is created and attached only for those passes), and how
 * much uniform data the pass' draws captured (uploaded to the ring in one write).
 */
class WGRenderPass implements RenderPass {
  private readonly commands: PassCommand[] = [];
  private staging: Uint8Array;
  private used = 0;
  private ended = false;

  constructor(
    private readonly device: WebGPUDevice,
    private readonly target: PassTarget,
    private readonly options?: FrameOptions,
  ) {
    this.staging = device.takeStaging();
  }

  setViewport(r: Rect): void {
    this.commands.push({ kind: 'viewport', x: r.x, y: r.y, w: Math.max(1, r.width), h: Math.max(1, r.height) });
  }

  setScissor(r: Rect | null): void {
    const s = this.target;
    if (!r) {
      this.commands.push({ kind: 'scissor', x: 0, y: 0, w: s.width, h: s.height });
      return;
    }
    const x = Math.max(0, Math.min(s.width, Math.floor(r.x)));
    const y = Math.max(0, Math.min(s.height, Math.floor(r.y)));
    const w = Math.max(0, Math.min(s.width - x, Math.ceil(r.width)));
    const h = Math.max(0, Math.min(s.height - y, Math.ceil(r.height)));
    this.commands.push({ kind: 'scissor', x, y, w, h });
  }

  /** Copies the uniform values into this pass' staging area; returns their ring offset. */
  private capture(u: WGUniforms): number {
    const align = this.device.uniformAlignment;
    const offset = Math.ceil(this.used / align) * align;
    const data = u.cpu.data;
    const end = offset + data.byteLength;
    if (end > this.staging.byteLength) {
      const next = new Uint8Array(Math.max(end, this.staging.byteLength * 2));
      next.set(this.staging.subarray(0, this.used));
      this.staging = next;
    }
    this.staging.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), offset);
    this.used = end;
    return offset;
  }

  draw(call: DrawCall): void {
    const pipeline = (call.pipeline as PipelineRef<WGPipeline>).impl;
    const desc = pipeline.descriptor;
    const instances = call.instanceCount ?? 1;
    if (instances <= 0 || call.vertexCount <= 0) return;
    const uniformOffset = this.capture(call.uniforms as WGUniforms);
    const textures = (desc.textures ?? []).map((name) => call.textures?.[name] as WGTexture | undefined);
    const buffers = desc.buffers.map((layout) => {
      const b = call.vertexBuffers[layout.name] as WGBuffer | undefined;
      if (!b) throw new Error(`[gpu] missing vertex buffer "${layout.name}" for ${desc.label ?? 'pipeline'}`);
      return { handle: b.handle, offset: call.vertexBufferOffsets?.[layout.name] ?? 0 };
    });
    const index = call.indexBuffer ? (call.indexBuffer as WGBuffer).handle : null;
    this.commands.push({ kind: 'draw', pipeline, uniformOffset, textures, buffers, index, count: call.vertexCount, instances, first: call.firstVertex ?? 0 });
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    const device = this.device;
    const target = this.target;
    let depth = target.depthUsed;
    for (const c of this.commands) if (c.kind === 'draw' && c.pipeline.descriptor.depth) depth = true;
    target.depthUsed = depth;
    // One upload of every draw's uniforms, ordered before this pass' commands on the queue.
    device.uploadUniforms(this.staging, this.used);
    const c = this.options?.clearColor ?? [0, 0, 0, 0];
    const encoder = device.gpu.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [target.colorAttachment({ r: c[0], g: c[1], b: c[2], a: c[3] })],
      depthStencilAttachment: depth ? { view: target.depthView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' } : undefined,
    });
    let bound: GPURenderPipeline | null = null;
    for (const cmd of this.commands) {
      if (cmd.kind === 'viewport') pass.setViewport(cmd.x, cmd.y, cmd.w, cmd.h, 0, 1);
      else if (cmd.kind === 'scissor') pass.setScissorRect(cmd.x, cmd.y, cmd.w, cmd.h);
      else if (cmd.kind === 'draw') {
        const handle = cmd.pipeline.handle(depth);
        if (handle !== bound) pass.setPipeline((bound = handle));
        pass.setBindGroup(0, cmd.pipeline.bindGroup(cmd.textures), [cmd.uniformOffset]);
        cmd.buffers.forEach((b, slot) => pass.setVertexBuffer(slot, b.handle, b.offset));
        if (cmd.index) {
          pass.setIndexBuffer(cmd.index, 'uint32');
          pass.drawIndexed(cmd.count, cmd.instances, cmd.first, 0, 0);
        } else pass.draw(cmd.count, cmd.instances, cmd.first, 0);
      }
    }
    pass.end();
    device.gpu.queue.submit([encoder.finish()]);
    device.returnStaging(this.staging);
  }
}

class WGRenderTarget implements GpuRenderTarget, PassTarget {
  width = 1;
  height = 1;
  depthUsed = false;
  private color: GPUTexture | null = null;
  private depth: GPUTexture | null = null;

  constructor(private readonly device: WebGPUDevice, width: number, height: number) {
    this.resize(width, height);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height && this.color) return;
    this.width = w;
    this.height = h;
    this.release();
    this.color = this.device.allocTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }, 4);
  }

  private release(): void {
    if (this.color) this.device.freeTexture(this.color);
    if (this.depth) this.device.freeTexture(this.depth);
    this.color = null;
    this.depth = null;
  }

  colorAttachment(clear: GPUColor): GPURenderPassColorAttachment {
    return { view: this.color!.createView(), loadOp: 'clear', storeOp: 'store', clearValue: clear };
  }

  depthView(): GPUTextureView {
    this.depth ??= this.device.allocTexture({ size: [this.width, this.height], format: DEPTH_FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT }, 4, true);
    return this.depth.createView();
  }

  beginPass(options?: FrameOptions): RenderPass {
    return new WGRenderPass(this.device, this, options);
  }

  /** Readback buffer reused by every pick (a read that overlaps one still mapping gets its own). */
  private staging: GPUBuffer | null = null;
  private stagingBusy = false;

  async readPixel(x: number, y: number): Promise<Uint8Array> {
    const gpu = this.device.gpu;
    const shared = !this.stagingBusy;
    const create = () => gpu.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const buf = shared ? (this.staging ??= create()) : create();
    if (shared) this.stagingBusy = true;
    try {
      const enc = gpu.createCommandEncoder();
      enc.copyTextureToBuffer(
        { texture: this.color!, origin: [Math.min(this.width - 1, Math.max(0, Math.floor(x))), Math.min(this.height - 1, Math.max(0, Math.floor(y)))] },
        { buffer: buf, bytesPerRow: 256 },
        [1, 1],
      );
      gpu.queue.submit([enc.finish()]);
      await buf.mapAsync(GPUMapMode.READ);
      const out = new Uint8Array(buf.getMappedRange(0, 4).slice(0));
      buf.unmap();
      return out;
    } finally {
      if (!shared) buf.destroy();
      else {
        this.stagingBusy = false;
        // Destroyed while mapping: the buffer is released now.
        if (this.staging !== buf) buf.destroy();
      }
    }
  }

  destroy(): void {
    this.release();
    // A read in flight releases the buffer when it settles.
    if (!this.stagingBusy) this.staging?.destroy();
    this.staging = null;
  }
}

export class WebGPUDevice implements GpuDevice {
  readonly type = 'webgpu' as const;
  readonly format: GPUTextureFormat;
  readonly sampleCount: number;
  readonly limits;
  readonly stats: DeviceStats = emptyStats();
  /** Dynamic uniform offsets must be multiples of this (256 on most adapters). */
  readonly uniformAlignment: number;
  lost = false;
  private readonly lostCallbacks = new Set<(reason: string) => void>();
  private fallback: WGTexture | null = null;
  /** Set by destroy(): an intentional destroy is not reported as a loss. */
  private destroyed = false;
  private readonly pipelines = new PipelineCache<WGPipeline>(this.stats);
  private readonly tracked = new Map<GPUTexture, { bytes: number; depth: boolean }>();
  /** Uniform values of every draw of a pass, written once per pass (see WGRenderPass). */
  private ring: { buffer: GPUBuffer; size: number; version: number } | null = null;
  private ringVersion = 0;
  private readonly stagingPool: Uint8Array[] = [];

  constructor(readonly gpu: GPUDevice, options: DeviceOptions = {}) {
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.sampleCount = options.antialias === false ? 1 : 4;
    this.limits = { maxTextureSize: gpu.limits.maxTextureDimension2D, maxInstances: 1 << 24 };
    this.uniformAlignment = gpu.limits.minUniformBufferOffsetAlignment || 256;
    gpu.lost.then((info) => {
      this.lost = true;
      this.pipelines.clear();
      if (this.destroyed) return;
      for (const cb of this.lostCallbacks) cb(info.message || info.reason || 'device lost');
    });
    gpu.addEventListener?.('uncapturederror', (e) => console.error('[gpu] WebGPU error:', (e as GPUUncapturedErrorEvent).error.message));
  }

  /** Creates a texture and counts it in {@link stats}. */
  allocTexture(desc: GPUTextureDescriptor, bytesPerTexel: number, depth = false): GPUTexture {
    const t = this.gpu.createTexture(desc);
    const [w, h] = desc.size as number[];
    const bytes = w * h * bytesPerTexel * (desc.sampleCount ?? 1);
    this.tracked.set(t, { bytes, depth });
    this.stats.textures++;
    this.stats.textureBytes += bytes;
    if (depth) this.stats.depthTextures++;
    return t;
  }

  freeTexture(t: GPUTexture): void {
    const info = this.tracked.get(t);
    if (info) {
      this.tracked.delete(t);
      this.stats.textures--;
      this.stats.textureBytes -= info.bytes;
      if (info.depth) this.stats.depthTextures--;
    }
    t.destroy();
  }

  fallbackTexture(): WGTexture {
    if (!this.fallback) this.fallback = new WGTexture(this, { width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
    return this.fallback;
  }

  /** The shared uniform buffer every pass uploads its draws' values to. */
  uniformRing(): { buffer: GPUBuffer; size: number; version: number } {
    if (!this.ring) this.growRing(64 * 1024);
    return this.ring!;
  }

  private growRing(size: number): void {
    this.ring?.buffer.destroy();
    const s = Math.ceil(size / 256) * 256;
    this.ring = { buffer: this.gpu.createBuffer({ label: 'uniform-ring', size: s, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), size: s, version: ++this.ringVersion };
  }

  /**
   * Writes a pass' uniform values at the start of the ring. Passes reuse the same range:
   * queue writes and submits execute in order, so each pass reads its own values.
   */
  uploadUniforms(data: Uint8Array, used: number): void {
    if (used <= 0) return;
    const ring = this.uniformRing();
    if (used > ring.size) this.growRing(Math.max(used, ring.size * 2));
    this.gpu.queue.writeBuffer(this.ring!.buffer, 0, data.buffer, data.byteOffset, align4(used));
  }

  takeStaging(): Uint8Array {
    return this.stagingPool.pop() ?? new Uint8Array(16 * 1024);
  }

  returnStaging(b: Uint8Array): void {
    if (this.stagingPool.length < 8) this.stagingPool.push(b);
  }

  createBuffer(desc: BufferDescriptor): GpuBuffer {
    return new WGBuffer(this, desc.usage, desc);
  }

  createTexture(desc: TextureDescriptor): GpuTexture {
    return new WGTexture(this, desc);
  }

  getPipeline(desc: PipelineDescriptor): GpuPipeline {
    return this.pipelines.acquire(desc, (d) => new WGPipeline(this, d));
  }

  createPipeline(desc: PipelineDescriptor): GpuPipeline {
    return this.getPipeline(desc);
  }

  createUniforms(layout: UniformLayout): GpuUniforms {
    return new WGUniforms(layout);
  }

  createSurface(canvas: SurfaceCanvas): GpuSurface {
    return new WGSurface(this, canvas);
  }

  createRenderTarget(width: number, height: number): GpuRenderTarget {
    return new WGRenderTarget(this, width, height);
  }

  /** Compute pipelines by shader and entry point: repeated dispatches (re-binning on every pan) skip recompiling. */
  private computePipelines = new Map<string, GPUComputePipeline>();

  /** General-purpose compute dispatch with optional readback. */
  async compute(desc: ComputeDescriptor): Promise<ArrayBuffer[]> {
    const gpu = this.gpu;
    const entryPoint = desc.entry ?? 'main';
    const cacheKey = `${entryPoint}
${desc.wgsl}`;
    let pipeline = this.computePipelines.get(cacheKey);
    if (!pipeline) {
      const module = gpu.createShaderModule({ code: desc.wgsl });
      pipeline = gpu.createComputePipeline({ layout: 'auto', compute: { module, entryPoint } });
      // A handful of shaders in practice; the cap only guards against generated WGSL.
      if (this.computePipelines.size >= 32) this.computePipelines.clear();
      this.computePipelines.set(cacheKey, pipeline);
    }
    const buffers = desc.buffers.map((b) => {
      const size = Math.max(16, Math.ceil((b.data?.byteLength ?? b.byteLength ?? 16) / 4) * 4);
      const buf = gpu.createBuffer({ size, usage: (b.uniform ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE) | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
      if (b.data) gpu.queue.writeBuffer(buf, 0, b.data.buffer, b.data.byteOffset, b.data.byteLength);
      return { buf, size, spec: b };
    });
    const group = gpu.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: buffers.map((b, i) => ({ binding: i, resource: { buffer: b.buf } })) });
    const enc = gpu.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(desc.workgroups[0], desc.workgroups[1] ?? 1, desc.workgroups[2] ?? 1);
    pass.end();
    const reads = buffers.filter((b) => b.spec.readback).map((b) => {
      const staging = gpu.createBuffer({ size: b.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      enc.copyBufferToBuffer(b.buf, 0, staging, 0, b.size);
      return staging;
    });
    gpu.queue.submit([enc.finish()]);
    const out: ArrayBuffer[] = [];
    for (const s of reads) {
      await s.mapAsync(GPUMapMode.READ);
      out.push(s.getMappedRange().slice(0));
      s.unmap();
      s.destroy();
    }
    for (const b of buffers) b.buf.destroy();
    return out;
  }

  onLost(callback: (reason: string) => void): () => void {
    this.lostCallbacks.add(callback);
    return () => this.lostCallbacks.delete(callback);
  }

  destroy(): void {
    this.destroyed = true;
    this.pipelines.clear();
    this.gpu.destroy();
  }
}

export const webgpuBackend: GpuBackend = {
  type: 'webgpu',
  isSupported() {
    return typeof navigator !== 'undefined' && !!navigator.gpu;
  },
  async createDevice(options) {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: options?.powerPreference ?? 'high-performance' });
    if (!adapter) throw new Error('[gpu] no WebGPU adapter available');
    const device = await adapter.requestDevice();
    return new WebGPUDevice(device, options);
  },
};
