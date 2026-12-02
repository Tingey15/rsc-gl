import type { GpuDevice } from '@rsc-gl/gpu';

/** A grid over a data-space viewport: `nx × ny` cells covering [x0, x1] × [y0, y1]. */
export interface BinGrid {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  nx: number;
  ny: number;
}

/* ------------------------------------------------------------------ WebGPU compute: one atomic add per point */

const BIN_WGSL = /* wgsl */ `
struct Params { x0: f32, y0: f32, sx: f32, sy: f32, nx: u32, ny: u32, count: u32, pad: u32 };
@group(0) @binding(0) var<storage, read> pos: array<vec2f>;
@group(0) @binding(1) var<storage, read_write> bins: array<atomic<u32>>;
@group(0) @binding(2) var<uniform> p: Params;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let stride = groups.x * 256u;
  for (var i = id.x; i < p.count; i = i + stride) {
    let q = pos[i];
    let cx = floor((q.x - p.x0) * p.sx);
    let cy = floor((q.y - p.y0) * p.sy);
    if (cx < 0.0 || cy < 0.0 || cx >= f32(p.nx) || cy >= f32(p.ny)) { continue; }
    atomicAdd(&bins[u32(cy) * p.nx + u32(cx)], 1u);
  }
}
`;

/** Bins interleaved x,y positions on the GPU (WebGPU only: `device.compute`). */
export async function binOnGpu(device: GpuDevice, positions: Float32Array, g: BinGrid): Promise<Uint32Array> {
  const params = new ArrayBuffer(32);
  new Float32Array(params, 0, 4).set([g.x0, g.y0, g.nx / (g.x1 - g.x0), g.ny / (g.y1 - g.y0)]);
  new Uint32Array(params, 16, 4).set([g.nx, g.ny, positions.length / 2, 0]);
  const [out] = await device.compute!({
    wgsl: BIN_WGSL,
    buffers: [{ data: positions }, { byteLength: g.nx * g.ny * 4, readback: true }, { data: new Uint32Array(params), uniform: true }],
    workgroups: [Math.min(4096, Math.ceil(positions.length / 2 / 256))],
  });
  return new Uint32Array(out, 0, g.nx * g.ny);
}

/* ------------------------------------------------------------------ Web Worker: the same loop on typed arrays, off the main thread */

const WORKER_SRC = `
let pos = null;
self.onmessage = (e) => {
  const m = e.data;
  if (m.positions) { pos = m.positions; return; }
  const { id, x0, y0, x1, y1, nx, ny } = m;
  const bins = new Uint32Array(nx * ny);
  const sx = nx / (x1 - x0), sy = ny / (y1 - y0);
  for (let i = 0, n = pos.length; i < n; i += 2) {
    const cx = Math.floor((pos[i] - x0) * sx), cy = Math.floor((pos[i + 1] - y0) * sy);
    if (cx >= 0 && cy >= 0 && cx < nx && cy < ny) bins[cy * nx + cx]++;
  }
  self.postMessage({ id, bins }, [bins.buffer]);
};
`;

/** A worker that holds its own copy of the positions and bins them on request. */
export function createBinWorker(positions: Float32Array) {
  const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  worker.postMessage({ positions: positions.slice() });
  let seq = 0;
  const pending = new Map<number, { resolve: (bins: Uint32Array) => void; reject: (err: Error) => void }>();
  worker.onmessage = (e: MessageEvent<{ id: number; bins: Uint32Array }>) => {
    pending.get(e.data.id)?.resolve(e.data.bins);
    pending.delete(e.data.id);
  };
  return {
    bin(g: BinGrid): Promise<Uint32Array> {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, ...g });
      });
    },
    /** Stops the worker; jobs still running reject, so callers never wait forever. */
    terminate: () => {
      worker.terminate();
      for (const p of pending.values()) p.reject(new Error('Binning worker terminated'));
      pending.clear();
    },
  };
}
