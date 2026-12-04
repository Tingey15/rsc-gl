import { describe, expect, it } from 'vitest';
import { ease, EASING_ID } from '../animation/easing';
import { GLSL_LIB, WGSL_LIB } from '../marks/shader-lib';
import { sankeySeries } from '../series/standalone';
import type { NormalizeContext, ResolvedSeries } from '../series/types';

/** JS port of the shader backOut polynomial (no pow on a negative base). */
function shaderBackOut(t0: number): number {
  const t = Math.min(1, Math.max(0, t0));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const s = t - 1;
  return 1 + c3 * s * s * s + c1 * s * s;
}

describe('backOut easing on the GPU', () => {
  it('shader sources never raise a negative base to a power', () => {
    for (const src of [GLSL_LIB, WGSL_LIB]) {
      expect(src).not.toMatch(/pow\(\s*t\s*-\s*1\.0/);
      expect(src).toContain('s * s * s');
    }
  });

  it('CPU backOut matches the shader polynomial', () => {
    for (let i = 0; i <= 200; i++) {
      const t = i / 200;
      const v = shaderBackOut(t);
      expect(Number.isFinite(v)).toBe(true);
      expect(ease(t, EASING_ID.backOut)).toBeCloseTo(v, 12);
    }
  });
});

describe('sankey node values', () => {
  it('uses the larger of incoming and outgoing flow, not half the touching total', () => {
    const ctx: NormalizeContext = {
      axisData: () => undefined as never,
      nextColor: () => '#3b6fe0',
      scheme: 'light',
      nextIndex: (() => {
        let i = 0;
        return () => i++;
      })(),
      isHidden: () => false,
    };
    const [s] = sankeySeries.normalize(
      {
        type: 'sankey',
        links: [
          { source: 'a', target: 'b', value: 5 },
          { source: 'a', target: 'c', value: 3 },
          { source: 'b', target: 'd', value: 2 },
        ],
      } as never,
      ctx,
    ) as ResolvedSeries[];
    const node = (id: string) => s.points.find((p) => p.datum?.__kind === 'node' && p.key === id)!.y;
    expect(node('a')).toBe(8);
    expect(node('b')).toBe(5);
    expect(node('c')).toBe(3);
    expect(node('d')).toBe(2);
  });
});
