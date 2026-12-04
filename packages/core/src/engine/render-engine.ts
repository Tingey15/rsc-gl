import { createDevice, type BackendType, type GpuBackend, type GpuDevice } from '@rsc-gl/gpu';
import { isVectorDevice } from './vector';

/** Anything the engine can schedule frames for (2D charts, 3D scenes, custom layers). */
export interface Renderable {
  /** Renders one frame. Returns true when it needs another frame (animation running). */
  renderFrame(now: number): boolean;
  /** Called after device loss with the replacement device (possibly of a different backend type). */
  onDeviceChanged(device: GpuDevice): void;
  /** Called when no replacement device could be created after a loss. */
  onDeviceFailed?(error: Error): void;
}

/** Losses of one backend within this window count towards switching to the next backend. */
const LOSS_WINDOW_MS = 30_000;
/** Losses within the window after which the engine stops using that backend (when another one is available). */
const MAX_LOSSES = 3;
/** Attempts to create a replacement device before giving up. */
const MAX_RECOVERY_ATTEMPTS = 4;

export interface RenderEngineOptions {
  backends: GpuBackend[];
  prefer?: BackendType;
  antialias?: boolean;
}

/**
 * One engine (and thus one GPU device) per backend configuration per page.
 * All charts share a single requestAnimationFrame loop; a chart only renders
 * when invalidated or while animating.
 */
export class RenderEngine {
  private static engines = new Map<string, RenderEngine>();

  static get(options: RenderEngineOptions): RenderEngine {
    const key = `${options.backends.map((b) => b.type).join(',')}|${options.prefer ?? ''}|${options.antialias ?? true}`;
    let engine = RenderEngine.engines.get(key);
    if (!engine) {
      engine = new RenderEngine(options);
      RenderEngine.engines.set(key, engine);
    }
    return engine;
  }

  /** All engines created on this page (diagnostics / docs tooling). */
  static all(): RenderEngine[] {
    return [...RenderEngine.engines.values()];
  }

  private devicePromise: Promise<GpuDevice> | null = null;
  private device: GpuDevice | null = null;
  /** Times of recent device losses (see LOSS_WINDOW_MS). */
  private losses: number[] = [];
  /** Backends dropped after repeated losses; later devices use the remaining ones. */
  private readonly excluded = new Set<BackendType>();
  private recovering = false;
  private readonly members = new Set<Renderable>();
  private readonly dirty = new Set<Renderable>();
  private raf = 0;
  /** Frames rendered in the last second (all charts). */
  fps = 0;
  private frameCount = 0;
  private fpsWindow = 0;

  private constructor(private readonly options: RenderEngineOptions) {}

  /** Resolves the shared device, creating it on first use. */
  getDevice(): Promise<GpuDevice> {
    if (this.device && !this.device.lost) return Promise.resolve(this.device);
    if (!this.devicePromise) {
      const backends = this.options.backends.filter((b) => !this.excluded.has(b.type));
      this.devicePromise = createDevice({
        backends: backends.length ? backends : this.options.backends,
        prefer: this.options.prefer,
        antialias: this.options.antialias,
      }).then((device) => {
        this.device = device;
        device.onLost((reason) => this.handleLoss(reason));
        return device;
      });
      this.devicePromise.catch(() => {
        this.devicePromise = null;
      });
    }
    return this.devicePromise;
  }

  get backend(): BackendType | null {
    return this.device?.type ?? null;
  }

  /** True once the engine holds a GPU device (WebGPU or WebGL2), false for the D3 renderers. */
  get gpu(): boolean {
    return !!this.device && !isVectorDevice(this.device);
  }

  /** Charts and scenes currently drawing through this engine (engines outlive their charts). */
  get size(): number {
    return this.members.size;
  }

  private handleLoss(reason: string): void {
    const lostType = this.device?.type;
    this.device = null;
    this.devicePromise = null;
    const now = Date.now();
    this.losses = this.losses.filter((t) => now - t < LOSS_WINDOW_MS);
    this.losses.push(now);
    // A backend that keeps losing its device (driver crash, broken adapter) is dropped for the next one.
    const alternative = this.options.backends.some((b) => b.type !== lostType && !this.excluded.has(b.type));
    if (lostType && this.losses.length >= MAX_LOSSES && alternative) {
      this.excluded.add(lostType);
      this.losses = [];
      console.warn(`[rsc-gl] GPU device lost (${reason}); ${lostType} failed ${MAX_LOSSES} times, switching backend`);
    } else {
      console.warn(`[rsc-gl] GPU device lost (${reason}); recreating`);
    }
    this.recover(0);
  }

  /** Creates a replacement device with backoff and hands it to every member. */
  private recover(attempt: number): void {
    if (this.recovering) return;
    this.recovering = true;
    // Back off on repeated losses so a crashing driver is not hammered.
    const delay = attempt === 0 && this.losses.length <= 1 ? 0 : Math.min(4000, 100 * 2 ** (attempt + this.losses.length - 1));
    setTimeout(() => {
      this.getDevice().then(
        (device) => {
          this.recovering = false;
          for (const m of this.members) {
            try {
              m.onDeviceChanged(device);
              this.invalidate(m);
            } catch (e) {
              console.error('[rsc-gl] a chart could not move to the new GPU device', e);
            }
          }
        },
        (error: Error) => {
          this.recovering = false;
          if (attempt + 1 < MAX_RECOVERY_ATTEMPTS) {
            this.recover(attempt + 1);
            return;
          }
          console.error('[rsc-gl] could not recreate a GPU device', error);
          for (const m of this.members) m.onDeviceFailed?.(error);
        },
      );
    }, delay);
  }

  add(member: Renderable): void {
    this.members.add(member);
  }

  remove(member: Renderable): void {
    this.members.delete(member);
    this.dirty.delete(member);
  }

  invalidate(member: Renderable): void {
    if (!this.members.has(member)) return;
    this.dirty.add(member);
    if (!this.raf && typeof requestAnimationFrame !== 'undefined') {
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  private tick = (now: number) => {
    this.raf = 0;
    const batch = [...this.dirty];
    this.dirty.clear();
    for (const m of batch) {
      let again = false;
      try {
        again = m.renderFrame(now);
      } catch (e) {
        console.error('[rsc-gl] render error', e);
      }
      if (again) this.dirty.add(m);
    }
    this.frameCount++;
    if (now - this.fpsWindow >= 1000) {
      this.fps = Math.round((this.frameCount * 1000) / (now - this.fpsWindow || 1000));
      this.frameCount = 0;
      this.fpsWindow = now;
    }
    if (this.dirty.size > 0) this.raf = requestAnimationFrame(this.tick);
  };
}
