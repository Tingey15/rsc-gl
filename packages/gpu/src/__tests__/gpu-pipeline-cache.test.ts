import { describe, expect, it } from 'vitest';
import { emptyStats, PipelineCache, pipelineKey } from '../pipeline-cache';
import type { PipelineDescriptor } from '../types';

const desc = (over: Partial<PipelineDescriptor> = {}): PipelineDescriptor => ({
  label: 'a',
  shader: { glsl: { vertex: 'v', fragment: 'f' }, wgsl: 'w' },
  buffers: [{ name: 'quad', stepMode: 'vertex', stride: 8, attributes: [{ name: 'a_quad', location: 0, format: 'float32x2', offset: 0 }] }],
  uniforms: { fields: [{ name: 'x', type: 'vec4' }] },
  ...over,
});

function cache() {
  const stats = emptyStats();
  const destroyed: number[] = [];
  let next = 1;
  const c = new PipelineCache<{ id: number; destroy(): void }>(stats);
  const create = () => {
    stats.pipelinesCompiled++;
    const id = next++;
    return { id, destroy: () => void destroyed.push(id) };
  };
  return { c, stats, destroyed, create };
}

describe('pipeline cache', () => {
  it('keys on shader sources and render state, not the label', () => {
    expect(pipelineKey(desc())).toBe(pipelineKey(desc({ label: 'b' })));
    expect(pipelineKey(desc())).not.toBe(pipelineKey(desc({ blend: 'additive' })));
    expect(pipelineKey(desc())).not.toBe(pipelineKey(desc({ depth: true })));
    expect(pipelineKey(desc())).not.toBe(pipelineKey(desc({ offscreen: true })));
    expect(pipelineKey(desc())).not.toBe(pipelineKey(desc({ topology: 'triangle-strip' })));
    expect(pipelineKey(desc())).not.toBe(pipelineKey(desc({ shader: { glsl: { vertex: 'v2', fragment: 'f' }, wgsl: 'w' } })));
    expect(pipelineKey(desc())).not.toBe(pipelineKey(desc({ uniforms: { fields: [{ name: 'x', type: 'vec2' }] } })));
  });

  it('shares one compiled pipeline between references and frees it after the last release', () => {
    const { c, stats, destroyed, create } = cache();
    const refs = Array.from({ length: 20 }, () => c.acquire(desc(), create));
    expect(stats.pipelineRequests).toBe(20);
    expect(stats.pipelinesCompiled).toBe(1);
    expect(new Set(refs.map((r) => r.impl)).size).toBe(1);
    for (const r of refs.slice(1)) r.destroy();
    refs[1].destroy(); // double release is ignored
    expect(destroyed).toEqual([]);
    refs[0].destroy();
    // Unreferenced pipelines stay briefly for reuse, then go once enough others are idle.
    expect(destroyed).toEqual([]);
    for (let i = 0; i < 40; i++) c.acquire(desc({ shader: { glsl: { vertex: `v${i}`, fragment: 'f' }, wgsl: 'w' } }), create).destroy();
    expect(destroyed).toContain(1);
    expect(stats.pipelinesLive).toBeLessThanOrEqual(32);
  });

  it('reuses an idle pipeline instead of compiling again', () => {
    const { c, stats, create } = cache();
    c.acquire(desc(), create).destroy();
    c.acquire(desc(), create);
    expect(stats.pipelinesCompiled).toBe(1);
  });

  it('clear destroys everything and ignores later releases', () => {
    const { c, destroyed, create } = cache();
    const a = c.acquire(desc(), create);
    c.clear();
    expect(destroyed).toEqual([1]);
    a.destroy();
    expect(destroyed).toEqual([1]);
    c.acquire(desc(), create);
    expect(destroyed).toEqual([1]);
  });
});
