import type { DeviceStats, GpuPipeline, PipelineDescriptor } from './types';

/**
 * Cache key of a pipeline: shader sources plus every piece of render state. The label is
 * left out, so marks of one kind share a program whatever they are called.
 */
export function pipelineKey(d: PipelineDescriptor): string {
  const s = d.shader;
  const buffers = d.buffers
    .map((b) => `${b.name}:${b.stepMode}:${b.stride}:${b.attributes.map((a) => `${a.name}@${a.location}:${a.format}+${a.offset}`).join(',')}`)
    .join(';');
  const uniforms = d.uniforms.fields.map((f) => `${f.name}:${f.type}`).join(',');
  const state = [d.topology ?? 'triangle-list', d.blend ?? 'alpha', d.depth ? 'D' : '-', d.cullBackFaces ? 'C' : '-', d.offscreen ? 'O' : '-'].join('|');
  return [state, buffers, uniforms, (d.textures ?? []).join(','), s.vertexEntry ?? '', s.fragmentEntry ?? '', s.glsl.vertex, s.glsl.fragment, s.wgsl].join('\u0000');
}

/** A compiled pipeline owned by a {@link PipelineCache}. */
export interface PipelineImpl {
  readonly id: number;
  destroy(): void;
}

let nextRefId = 1;

/** One mark's reference to a shared pipeline; `destroy` releases it (once). */
export class PipelineRef<T extends PipelineImpl> implements GpuPipeline {
  readonly id = nextRefId++;
  private released = false;

  constructor(
    readonly impl: T,
    readonly descriptor: PipelineDescriptor,
    private readonly release: () => void,
  ) {}

  destroy(): void {
    if (this.released) return;
    this.released = true;
    this.release();
  }
}

interface Entry<T> {
  key: string;
  impl: T;
  refs: number;
}

/** Unreferenced pipelines kept for reuse (a page that destroys and recreates its charts skips recompiling). */
const IDLE = 32;

/**
 * Ref-counted pipeline cache shared by the backends. A pipeline is destroyed once no
 * reference uses it and it falls out of the small idle list, or when the cache is cleared
 * (device loss / destroy).
 */
export class PipelineCache<T extends PipelineImpl> {
  private readonly entries = new Map<string, Entry<T>>();
  /** Unreferenced entries, oldest first. */
  private readonly idle = new Map<string, Entry<T>>();

  constructor(private readonly stats: DeviceStats) {}

  acquire(desc: PipelineDescriptor, create: (desc: PipelineDescriptor) => T): PipelineRef<T> {
    this.stats.pipelineRequests++;
    const key = pipelineKey(desc);
    let e = this.entries.get(key);
    if (!e) {
      e = { key, impl: create(desc), refs: 0 };
      this.entries.set(key, e);
      this.stats.pipelinesLive = this.entries.size;
    }
    this.idle.delete(key);
    e.refs++;
    const entry = e;
    return new PipelineRef(entry.impl, desc, () => this.release(entry));
  }

  private release(e: Entry<T>): void {
    // Cleared (device lost or destroyed): the program is gone already.
    if (this.entries.get(e.key) !== e) return;
    e.refs--;
    if (e.refs > 0) return;
    this.idle.set(e.key, e);
    if (this.idle.size <= IDLE) return;
    const oldest = this.idle.values().next().value!;
    this.idle.delete(oldest.key);
    this.entries.delete(oldest.key);
    this.stats.pipelinesLive = this.entries.size;
    oldest.impl.destroy();
  }

  /** Destroys every pipeline (device loss / destroy). References released later are ignored. */
  clear(): void {
    for (const e of this.entries.values()) e.impl.destroy();
    this.entries.clear();
    this.idle.clear();
    this.stats.pipelinesLive = 0;
  }
}

export function emptyStats(): DeviceStats {
  return { pipelineRequests: 0, pipelinesCompiled: 0, pipelinesLive: 0, textures: 0, textureBytes: 0, depthTextures: 0 };
}
