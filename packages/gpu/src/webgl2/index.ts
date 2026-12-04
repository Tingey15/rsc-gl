import { emptyStats, PipelineCache, type PipelineRef } from '../pipeline-cache';
import { prepareGlsl } from '../shader-prelude';
import { UniformData } from '../uniforms';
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

const FORMAT: Record<VertexFormat, { size: number; type: number; normalized: boolean; integer: boolean }> = {
  float32: { size: 1, type: 0x1406, normalized: false, integer: false },
  float32x2: { size: 2, type: 0x1406, normalized: false, integer: false },
  float32x3: { size: 3, type: 0x1406, normalized: false, integer: false },
  float32x4: { size: 4, type: 0x1406, normalized: false, integer: false },
  unorm8x4: { size: 4, type: 0x1401, normalized: true, integer: false },
  uint32: { size: 1, type: 0x1405, normalized: false, integer: true },
};

class GLBuffer implements GpuBuffer {
  readonly id = nextId++;
  /** Incremented whenever the underlying GL object changes (VAO cache key). */
  version = 0;
  handle: WebGLBuffer;
  byteLength: number;
  /** Cached vertex arrays that reference this buffer (dropped when it grows or is destroyed). */
  readonly vaoKeys = new Set<string>();
  private readonly target: number;

  constructor(private readonly device: WebGL2Device, desc: BufferDescriptor) {
    const gl = device.gl;
    this.usage = desc.usage;
    this.target = desc.usage === 'index' ? gl.ELEMENT_ARRAY_BUFFER : desc.usage === 'uniform' ? gl.UNIFORM_BUFFER : gl.ARRAY_BUFFER;
    this.handle = gl.createBuffer()!;
    this.byteLength = Math.max(4, desc.data?.byteLength ?? desc.byteLength ?? 4);
    gl.bindBuffer(this.target, this.handle);
    if (desc.data) gl.bufferData(this.target, desc.data, gl.DYNAMIC_DRAW);
    else gl.bufferData(this.target, this.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBuffer(this.target, null);
  }

  readonly usage: BufferDescriptor['usage'];

  write(data: ArrayBufferView, byteOffset = 0): void {
    const gl = this.device.gl;
    const end = byteOffset + data.byteLength;
    if (end > this.byteLength) this.grow(Math.max(end, Math.ceil(this.byteLength * 1.5)), byteOffset > 0);
    // Index buffers must not be bound to ARRAY_BUFFER while a VAO is bound; unbind VAO first.
    gl.bindVertexArray(null);
    gl.bindBuffer(this.target, this.handle);
    gl.bufferSubData(this.target, byteOffset, data);
    gl.bindBuffer(this.target, null);
  }

  private grow(size: number, preserve: boolean): void {
    const gl = this.device.gl;
    gl.bindVertexArray(null);
    const next = gl.createBuffer()!;
    // Bind to the buffer's own target first: WebGL fixes a buffer's type on its first bind, and a buffer first bound to
    // COPY_WRITE_BUFFER can never be bound as ELEMENT_ARRAY_BUFFER (index buffers that grew would stop drawing).
    gl.bindBuffer(this.target, next);
    gl.bufferData(this.target, size, gl.DYNAMIC_DRAW);
    gl.bindBuffer(this.target, null);
    if (preserve) {
      gl.bindBuffer(gl.COPY_READ_BUFFER, this.handle);
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, next);
      gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, this.byteLength);
      gl.bindBuffer(gl.COPY_READ_BUFFER, null);
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
    }
    gl.deleteBuffer(this.handle);
    this.handle = next;
    this.byteLength = size;
    this.version++;
    this.device.dropVaos(this.vaoKeys);
  }

  destroy(): void {
    this.device.dropVaos(this.vaoKeys);
    this.device.gl.deleteBuffer(this.handle);
  }
}

class GLTexture implements GpuTexture {
  readonly id = nextId++;
  readonly handle: WebGLTexture;
  width: number;
  height: number;
  private readonly format: 'rgba8unorm' | 'r8unorm';
  private bytes = 0;

  constructor(private readonly device: WebGL2Device, desc: TextureDescriptor) {
    const gl = device.gl;
    this.width = desc.width;
    this.height = desc.height;
    this.format = desc.format ?? 'rgba8unorm';
    this.handle = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.handle);
    const filter = desc.filter === 'nearest' ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    device.stats.textures++;
    this.upload(desc.data ?? null, desc.width, desc.height, true);
  }

  private get formats(): [internal: number, format: number, bpp: number] {
    const gl = this.device.gl;
    return this.format === 'r8unorm' ? [gl.R8, gl.RED, 1] : [gl.RGBA8, gl.RGBA, 4];
  }

  private account(width: number, height: number): void {
    const bytes = width * height * this.formats[2];
    this.device.stats.textureBytes += bytes - this.bytes;
    this.bytes = bytes;
  }

  /** Allocates (texImage2D) when the size changes, else updates in place (texSubImage2D). */
  private upload(data: Uint8Array | Uint8ClampedArray | null, width: number, height: number, allocate: boolean): void {
    const gl = this.device.gl;
    const [internal, format] = this.formats;
    gl.bindTexture(gl.TEXTURE_2D, this.handle);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const view = data ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null;
    if (allocate) {
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, gl.UNSIGNED_BYTE, view);
      this.account(width, height);
    } else if (view) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, format, gl.UNSIGNED_BYTE, view);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  write(data: Uint8Array | Uint8ClampedArray, width = this.width, height = this.height): void {
    const allocate = width !== this.width || height !== this.height;
    this.width = width;
    this.height = height;
    this.upload(data, width, height, allocate);
  }

  writeRegion(data: Uint8Array | Uint8ClampedArray, x: number, y: number, width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    const gl = this.device.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.handle);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, width, height, this.formats[1], gl.UNSIGNED_BYTE, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /** Uploads the `width` x `height` region at the source's top-left corner (premultiplied, as on WebGPU). */
  writeFromSource(source: TexImageSource, width: number, height: number): void {
    const gl = this.device.gl;
    const [internal, format] = this.formats;
    const allocate = width !== this.width || height !== this.height;
    this.width = width;
    this.height = height;
    gl.bindTexture(gl.TEXTURE_2D, this.handle);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    if (allocate) {
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, gl.UNSIGNED_BYTE, source);
      this.account(width, height);
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, format, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  destroy(): void {
    this.device.stats.textures--;
    this.account(0, 0);
    this.device.gl.deleteTexture(this.handle);
  }
}

class GLUniforms implements GpuUniforms {
  readonly id = nextId++;
  private readonly cpu: UniformData;
  readonly buffer: GLBuffer;

  constructor(device: WebGL2Device, readonly layout: UniformLayout) {
    this.cpu = new UniformData(layout);
    this.buffer = new GLBuffer(device, { usage: 'uniform', byteLength: this.cpu.packed.byteLength });
  }

  set(name: string, value: number | ArrayLike<number>): this {
    this.cpu.set(name, value);
    return this;
  }

  flush(): void {
    if (!this.cpu.dirty) return;
    this.buffer.write(this.cpu.data);
    this.cpu.dirty = false;
  }

  destroy(): void {
    this.buffer.destroy();
  }
}

/**
 * A linked program. Linking is not checked at creation: with KHR_parallel_shader_compile
 * the driver links on its own threads, so pipelines created during layout compile in
 * parallel and the status is read on first use, once COMPLETION_STATUS reports it done.
 */
class GLPipeline {
  readonly id = nextId++;
  readonly program: WebGLProgram;
  /** Cached vertex arrays built for this pipeline. */
  readonly vaoKeys = new Set<string>();
  private shaders: [WebGLShader, WebGLShader] | null;
  private verified = false;
  private textureLocations: (WebGLUniformLocation | null)[] | null = null;
  private sources: [string, string];

  constructor(private readonly device: WebGL2Device, readonly descriptor: PipelineDescriptor) {
    const gl = device.gl;
    this.sources = [prepareGlsl(descriptor.shader.glsl.vertex, descriptor), prepareGlsl(descriptor.shader.glsl.fragment, descriptor)];
    const vs = compile(gl, gl.VERTEX_SHADER, this.sources[0]);
    const fs = compile(gl, gl.FRAGMENT_SHADER, this.sources[1]);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    // The uniform block keeps the default binding point 0 (reset on link), so no
    // post-link query is needed before the first draw.
    this.shaders = [vs, fs];
    this.program = program;
    device.stats.pipelinesCompiled++;
  }

  /**
   * Checks the link once it has finished. While the driver still compiles (parallel
   * compile), the draw goes ahead (the GL waits for the program) and the check runs on a
   * later draw; without the extension it runs on the first draw.
   */
  verify(): void {
    if (this.verified) return;
    const gl = this.device.gl;
    const ext = this.device.parallelCompile;
    if (ext && !gl.getProgramParameter(this.program, ext.COMPLETION_STATUS_KHR)) return;
    this.verified = true;
    const [vs, fs] = this.shaders!;
    this.shaders = null;
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
      const label = this.descriptor.label ?? 'pipeline';
      const shaderError = shaderLog(gl, vs, this.sources[0], 'vertex', label) ?? shaderLog(gl, fs, this.sources[1], 'fragment', label);
      throw new Error(shaderError ?? `[gpu] link failed (${label}): ${gl.getProgramInfoLog(this.program)}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
  }

  /** Sampler uniform locations (looked up on first use: the query waits for the link). */
  samplerLocations(): (WebGLUniformLocation | null)[] {
    const gl = this.device.gl;
    return (this.textureLocations ??= (this.descriptor.textures ?? []).map((name) => gl.getUniformLocation(this.program, name)));
  }

  destroy(): void {
    const gl = this.device.gl;
    this.device.dropVaos(this.vaoKeys);
    if (this.shaders) for (const sh of this.shaders) gl.deleteShader(sh);
    this.shaders = null;
    gl.deleteProgram(this.program);
  }
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

/** A readable compile error with numbered source, or null when the shader compiled. */
function shaderLog(gl: WebGL2RenderingContext, shader: WebGLShader, source: string, kind: string, label: string): string | null {
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
  const log = gl.getShaderInfoLog(shader);
  const numbered = source
    .split('\n')
    .map((l, i) => `${String(i + 1).padStart(3)}: ${l}`)
    .join('\n');
  return `[gpu] ${kind} shader compile failed (${label}): ${log}\n${numbered}`;
}

const TOPOLOGY = { 'triangle-list': 0x0004, 'triangle-strip': 0x0005, 'line-list': 0x0001, 'point-list': 0x0000 } as const;

/** Most vertex arrays the device keeps (least recently used are deleted first). */
const MAX_VAOS = 2048;

/**
 * Surfaces share the device's single WebGL2 context. Each frame is drawn into the
 * bottom-left region of the device's multisampled framebuffer, resolved with
 * `blitFramebuffer` (only that region) into the default framebuffer, and copied from
 * there to the surface's own 2D canvas (GPU to GPU on accelerated canvases). This
 * avoids the per-page context limit when a dashboard contains many charts.
 */
class GLSurface implements GpuSurface {
  width = 1;
  height = 1;
  private readonly ctx2d: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

  constructor(private readonly device: WebGL2Device, readonly canvas: SurfaceCanvas) {
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new Error('[gpu] could not acquire 2D context for surface');
    this.ctx2d = ctx;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    if (this.canvas.width !== this.width) this.canvas.width = this.width;
    if (this.canvas.height !== this.height) this.canvas.height = this.height;
  }

  beginFrame(options?: FrameOptions): RenderPass {
    const device = this.device;
    const gl = device.gl;
    device.bindSurfaceTarget(this.width, this.height);
    gl.viewport(0, 0, this.width, this.height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, this.width, this.height);
    const c = options?.clearColor ?? [0, 0, 0, 0];
    gl.clearColor(c[0], c[1], c[2], c[3]);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    return new GLRenderPass(device, this, () => {
      gl.disable(gl.SCISSOR_TEST);
      device.resolveSurface(this.width, this.height);
      const bb = device.canvas;
      this.ctx2d.clearRect(0, 0, this.width, this.height);
      this.ctx2d.drawImage(bb, 0, bb.height - this.height, this.width, this.height, 0, 0, this.width, this.height);
    });
  }

  destroy(): void {}
}

class GLRenderPass implements RenderPass {
  constructor(
    private readonly device: WebGL2Device,
    private readonly surface: { width: number; height: number },
    private readonly onEnd: () => void,
  ) {}

  setViewport(r: Rect): void {
    const gl = this.device.gl;
    gl.viewport(r.x, this.surface.height - (r.y + r.height), r.width, r.height);
  }

  setScissor(r: Rect | null): void {
    const gl = this.device.gl;
    const s = r ?? { x: 0, y: 0, width: this.surface.width, height: this.surface.height };
    gl.scissor(Math.max(0, s.x), Math.max(0, this.surface.height - (s.y + s.height)), Math.max(0, s.width), Math.max(0, s.height));
  }

  draw(call: DrawCall): void {
    this.device.draw(call);
  }

  end(): void {
    this.onEnd();
  }
}

/** Runs `cb` on the next frame (a short timer where there are no frames, e.g. some workers). */
const nextFrame = (cb: () => void): void => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => cb());
  else setTimeout(cb, 4);
};

/**
 * Resolves once the GPU has passed `sync`, checking once per frame without blocking (gives up after
 * `maxFrames`, or when the context is lost, and resolves anyway). Deletes the fence.
 */
function waitForFence(gl: WebGL2RenderingContext, sync: WebGLSync, maxFrames = 120): Promise<void> {
  return new Promise((resolve) => {
    let frames = 0;
    const poll = () => {
      const status = gl.isContextLost() ? gl.WAIT_FAILED : gl.clientWaitSync(sync, 0, 0);
      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED || status === gl.WAIT_FAILED || ++frames >= maxFrames) {
        if (!gl.isContextLost()) gl.deleteSync(sync);
        resolve();
      } else nextFrame(poll);
    };
    nextFrame(poll);
  });
}

class GLRenderTarget implements GpuRenderTarget {
  width = 1;
  height = 1;
  private fb: WebGLFramebuffer;
  private color: WebGLTexture;
  private depth: WebGLRenderbuffer;
  private bytes = 0;

  constructor(private readonly device: WebGL2Device, width: number, height: number) {
    const gl = device.gl;
    this.fb = gl.createFramebuffer()!;
    this.color = gl.createTexture()!;
    this.depth = gl.createRenderbuffer()!;
    device.stats.textures += 2;
    device.stats.depthTextures++;
    this.resize(width, height);
  }

  resize(width: number, height: number): void {
    const gl = this.device.gl;
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    const bytes = this.width * this.height * 8;
    this.device.stats.textureBytes += bytes - this.bytes;
    this.bytes = bytes;
    gl.bindTexture(gl.TEXTURE_2D, this.color);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.width, this.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, this.width, this.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.color, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  beginPass(options?: FrameOptions): RenderPass {
    const gl = this.device.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.viewport(0, 0, this.width, this.height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, this.width, this.height);
    const c = options?.clearColor ?? [0, 0, 0, 0];
    gl.clearColor(c[0], c[1], c[2], c[3]);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    return new GLRenderPass(this.device, this, () => {
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    });
  }

  /** Pixel-pack buffers free for the next read (one per read in flight). */
  private pbos: WebGLBuffer[] = [];
  private destroyed = false;

  /**
   * Reads one pixel without stalling: the copy goes into a pixel-pack buffer, a fence marks it, and the
   * promise resolves on a later frame once the GPU has passed the fence (a synchronous `readPixels`
   * would wait for every queued command, often several milliseconds).
   */
  async readPixel(x: number, y: number): Promise<Uint8Array> {
    const gl = this.device.gl;
    const out = new Uint8Array(4);
    let pbo = this.pbos.pop();
    if (!pbo) {
      pbo = gl.createBuffer()!;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, 4, gl.STREAM_READ);
    } else gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.readPixels(Math.floor(x), this.height - 1 - Math.floor(y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    if (sync) await waitForFence(gl, sync);
    if (this.destroyed || this.device.lost) {
      if (!this.device.lost) gl.deleteBuffer(pbo);
      return out;
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.pbos.push(pbo);
    return out;
  }

  destroy(): void {
    const gl = this.device.gl;
    this.destroyed = true;
    for (const b of this.pbos) gl.deleteBuffer(b);
    this.pbos = [];
    this.device.stats.textures -= 2;
    this.device.stats.depthTextures--;
    this.device.stats.textureBytes -= this.bytes;
    this.bytes = 0;
    gl.deleteFramebuffer(this.fb);
    gl.deleteTexture(this.color);
    gl.deleteRenderbuffer(this.depth);
  }
}

/** Multisampled color + depth renderbuffers every surface draws into (one per device, grown as needed). */
interface MsaaTarget {
  fb: WebGLFramebuffer;
  color: WebGLRenderbuffer;
  depth: WebGLRenderbuffer;
  width: number;
  height: number;
  bytes: number;
}

export class WebGL2Device implements GpuDevice {
  readonly type = 'webgl2' as const;
  readonly canvas: SurfaceCanvas;
  readonly gl: WebGL2RenderingContext;
  readonly limits;
  readonly stats: DeviceStats = emptyStats();
  /** MSAA samples of the surface framebuffer (0 without antialiasing). */
  readonly samples: number;
  /** KHR_parallel_shader_compile, when available: programs link on driver threads. */
  readonly parallelCompile: { COMPLETION_STATUS_KHR: number } | null;
  lost = false;
  private readonly lostCallbacks = new Set<(reason: string) => void>();
  private readonly pipelines = new PipelineCache<GLPipeline>(this.stats);
  /** Vertex arrays by pipeline + buffer combination, least recently used first. */
  private readonly vaos = new Map<string, { vao: WebGLVertexArrayObject; owners: Set<string>[] }>();
  private msaa: MsaaTarget | null = null;
  private fallback: GLTexture | null = null;

  constructor(options: DeviceOptions = {}) {
    // Workers have no DOM: fall back to an OffscreenCanvas for the shared context.
    this.canvas = typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(1, 1);
    this.canvas.width = 1;
    this.canvas.height = 1;
    // The default framebuffer only receives resolved pixels: drawing (and depth) happens
    // in the device's multisampled framebuffer, so the context itself needs neither.
    const gl = (this.canvas as HTMLCanvasElement).getContext('webgl2', {
      antialias: false,
      alpha: true,
      premultipliedAlpha: true,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: options.powerPreference ?? 'high-performance',
    });
    if (!gl) throw new Error('[gpu] WebGL2 is not available');
    this.gl = gl;
    this.limits = { maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, maxInstances: 1 << 24 };
    this.samples = options.antialias === false ? 0 : Math.min(4, (gl.getParameter(gl.MAX_SAMPLES) as number) || 0);
    this.parallelCompile = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
    (this.canvas as HTMLCanvasElement).addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      this.pipelines.clear();
      this.vaos.clear();
      for (const cb of this.lostCallbacks) cb('webgl context lost');
    });
  }

  ensureBackbuffer(width: number, height: number): void {
    // Grow only (with headroom) so dashboards of different chart sizes do not thrash allocations.
    const max = this.limits.maxTextureSize;
    if (this.canvas.width < width) this.canvas.width = Math.min(max, Math.ceil(width * 1.25));
    if (this.canvas.height < height) this.canvas.height = Math.min(max, Math.ceil(height * 1.25));
  }

  /** Binds the multisampled framebuffer surfaces draw into, sized for a `width` x `height` frame. */
  bindSurfaceTarget(width: number, height: number): void {
    const gl = this.gl;
    this.ensureBackbuffer(width, height);
    const w = this.canvas.width;
    const h = this.canvas.height;
    let t = this.msaa;
    if (!t || t.width !== w || t.height !== h) {
      if (!t) {
        t = { fb: gl.createFramebuffer()!, color: gl.createRenderbuffer()!, depth: gl.createRenderbuffer()!, width: 0, height: 0, bytes: 0 };
        this.stats.textures += 2;
        this.stats.depthTextures++;
      }
      const samples = Math.max(1, this.samples);
      const bytes = w * h * 8 * samples;
      this.stats.textureBytes += bytes - t.bytes;
      Object.assign(t, { width: w, height: h, bytes });
      const storage = (rb: WebGLRenderbuffer, format: number) => {
        gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
        if (this.samples > 0) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, format, w, h);
        else gl.renderbufferStorage(gl.RENDERBUFFER, format, w, h);
      };
      storage(t.color, gl.RGBA8);
      storage(t.depth, gl.DEPTH_COMPONENT24);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, t.color);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.depth);
      this.msaa = t;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
  }

  /** Resolves the frame's region (bottom-left `width` x `height`) into the default framebuffer. */
  resolveSurface(width: number, height: number): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaa!.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** 1x1 white texture bound for texture slots a draw leaves empty (as on WebGPU). */
  fallbackTexture(): GLTexture {
    return (this.fallback ??= new GLTexture(this, { width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }));
  }

  /** Deletes the cached vertex arrays named in `keys` (a buffer grew or was destroyed, a pipeline was freed). */
  dropVaos(keys: Set<string>): void {
    if (!keys.size) return;
    // Deleting the visited entry while iterating a Set is well defined (owners may include `keys`).
    for (const key of keys) {
      const e = this.vaos.get(key);
      if (!e) continue;
      this.vaos.delete(key);
      for (const o of e.owners) o.delete(key);
      this.gl.deleteVertexArray(e.vao);
    }
    keys.clear();
  }

  createBuffer(desc: BufferDescriptor): GpuBuffer {
    return new GLBuffer(this, desc);
  }

  createTexture(desc: TextureDescriptor): GpuTexture {
    return new GLTexture(this, desc);
  }

  getPipeline(desc: PipelineDescriptor): GpuPipeline {
    return this.pipelines.acquire(desc, (d) => new GLPipeline(this, d));
  }

  createPipeline(desc: PipelineDescriptor): GpuPipeline {
    return this.getPipeline(desc);
  }

  createUniforms(layout: UniformLayout): GpuUniforms {
    return new GLUniforms(this, layout);
  }

  createSurface(canvas: SurfaceCanvas): GpuSurface {
    return new GLSurface(this, canvas);
  }

  createRenderTarget(width: number, height: number): GpuRenderTarget {
    return new GLRenderTarget(this, width, height);
  }

  onLost(callback: (reason: string) => void): () => void {
    this.lostCallbacks.add(callback);
    return () => this.lostCallbacks.delete(callback);
  }

  draw(call: DrawCall): void {
    const gl = this.gl;
    const pipeline = (call.pipeline as PipelineRef<GLPipeline>).impl;
    const desc = pipeline.descriptor;
    pipeline.verify();
    gl.useProgram(pipeline.program);

    // Fixed function state.
    const blend = desc.blend ?? 'alpha';
    if (blend === 'none') gl.disable(gl.BLEND);
    else {
      gl.enable(gl.BLEND);
      if (blend === 'additive') gl.blendFunc(gl.ONE, gl.ONE);
      else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    if (desc.depth) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
    } else {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
    }
    if (desc.cullBackFaces) gl.enable(gl.CULL_FACE);
    else gl.disable(gl.CULL_FACE);

    // Vertex array, cached per pipeline + buffer combination on the device: marks that
    // share a pipeline each keep their own entry, and entries go when a buffer does.
    let key = `${pipeline.id}|`;
    const buffers: GLBuffer[] = [];
    for (const layout of desc.buffers) {
      const b = call.vertexBuffers[layout.name] as GLBuffer | undefined;
      if (!b) throw new Error(`[gpu] missing vertex buffer "${layout.name}" for ${desc.label ?? 'pipeline'}`);
      buffers.push(b);
      key += `${b.id}.${b.version}@${call.vertexBufferOffsets?.[layout.name] ?? 0}|`;
    }
    const ib = call.indexBuffer as GLBuffer | undefined;
    if (ib) key += `i${ib.id}.${ib.version}`;
    const hit = this.vaos.get(key);
    let vao: WebGLVertexArrayObject;
    if (hit) {
      // Most recently used last.
      this.vaos.delete(key);
      this.vaos.set(key, hit);
      vao = hit.vao;
    } else {
      vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      desc.buffers.forEach((layout, i) => {
        const base = call.vertexBufferOffsets?.[layout.name] ?? 0;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i].handle);
        for (const attr of layout.attributes) {
          const f = FORMAT[attr.format];
          gl.enableVertexAttribArray(attr.location);
          if (f.integer) gl.vertexAttribIPointer(attr.location, f.size, f.type, layout.stride, base + attr.offset);
          else gl.vertexAttribPointer(attr.location, f.size, f.type, f.normalized, layout.stride, base + attr.offset);
          gl.vertexAttribDivisor(attr.location, layout.stepMode === 'instance' ? 1 : 0);
        }
      });
      if (ib) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib.handle);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      const owners = [pipeline.vaoKeys, ...buffers.map((b) => b.vaoKeys)];
      if (ib) owners.push(ib.vaoKeys);
      for (const o of owners) o.add(key);
      this.vaos.set(key, { vao, owners });
      if (this.vaos.size > MAX_VAOS) this.dropVaos(new Set([this.vaos.keys().next().value!]));
    }

    // Uniforms.
    const uniforms = call.uniforms as GLUniforms;
    uniforms.flush();
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, uniforms.buffer.handle);

    // Textures: an empty slot samples white, as on WebGPU.
    const names = desc.textures ?? [];
    if (names.length) {
      const locations = names.length > 1 ? pipeline.samplerLocations() : null;
      for (let i = 0; i < names.length; i++) {
        const tex = (call.textures?.[names[i]] as GLTexture | undefined) ?? this.fallbackTexture();
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, tex.handle);
        // Samplers default to unit 0, so only later slots need their unit set.
        const loc = locations?.[i];
        if (loc && i > 0) gl.uniform1i(loc, i);
      }
    }

    gl.bindVertexArray(vao);
    const mode = TOPOLOGY[desc.topology ?? 'triangle-list'];
    const instances = call.instanceCount ?? 1;
    if (instances > 0 && call.vertexCount > 0) {
      if (ib) gl.drawElementsInstanced(mode, call.vertexCount, gl.UNSIGNED_INT, (call.firstVertex ?? 0) * 4, instances);
      else gl.drawArraysInstanced(mode, call.firstVertex ?? 0, call.vertexCount, instances);
    }
    gl.bindVertexArray(null);
  }

  destroy(): void {
    this.pipelines.clear();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

export const webgl2Backend: GpuBackend = {
  type: 'webgl2',
  isSupported() {
    // Avoid creating a probe context: contexts are a scarce per-page resource.
    // Workers have no document but can use WebGL2 through OffscreenCanvas.
    return (typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined') && typeof WebGL2RenderingContext !== 'undefined';
  },
  async createDevice(options) {
    return new WebGL2Device(options);
  },
};
