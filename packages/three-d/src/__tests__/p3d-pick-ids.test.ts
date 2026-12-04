import { describe, expect, it } from 'vitest';
import type { GpuDevice } from '@rsc-gl/gpu';
import type { MarkItem } from '@rsc-gl/core';
import { MAX_PICK_ID, PickIds } from '../pick-ids';
import { BoxMark, SpriteMark, type BoxAttrs, type SpriteAttrs } from '../marks3d';

const series = (si: number, n: number) => Array.from({ length: n }, (_, di) => ({ seriesIndex: si, dataIndex: di }));

/** What the shaders do: id → RGB8 → the pixel the chart reads back. */
const roundTrip = (ids: PickIds, si: number, di: number) => ids.decode(PickIds.fromPixel([...PickIds.toPixel(ids.encode(si, di)), 255]));

describe('3D pick ids', () => {
  it('round-trips every index of a 100k-point series (above the old 65,535 limit)', () => {
    const ids = new PickIds(series(0, 100_000));
    expect(ids.size).toBe(100_000);
    for (let di = 0; di < 100_000; di++) {
      const back = roundTrip(ids, 0, di);
      if (back?.seriesIndex !== 0 || back.dataIndex !== di) throw new Error(`index ${di} decoded as ${JSON.stringify(back)}`);
    }
    expect(roundTrip(ids, 0, 99_999)).toEqual({ seriesIndex: 0, dataIndex: 99_999 });
    expect(roundTrip(ids, 0, 65_536)).toEqual({ seriesIndex: 0, dataIndex: 65_536 });
  });

  it('shares the 24-bit range across several large series', () => {
    const ids = new PickIds([...series(0, 100_000), ...series(1, 3), ...series(4, 150_000)]);
    expect(roundTrip(ids, 0, 99_999)).toEqual({ seriesIndex: 0, dataIndex: 99_999 });
    expect(roundTrip(ids, 1, 0)).toEqual({ seriesIndex: 1, dataIndex: 0 });
    expect(roundTrip(ids, 1, 2)).toEqual({ seriesIndex: 1, dataIndex: 2 });
    expect(roundTrip(ids, 4, 0)).toEqual({ seriesIndex: 4, dataIndex: 0 });
    expect(roundTrip(ids, 4, 149_999)).toEqual({ seriesIndex: 4, dataIndex: 149_999 });
    // Distinct ids everywhere.
    expect(new Set([ids.encode(0, 99_999), ids.encode(1, 0), ids.encode(4, 0)]).size).toBe(3);
  });

  it('treats 0, unknown series and ids past the table as nothing', () => {
    const ids = new PickIds(series(2, 10));
    expect(ids.decode(0)).toBeNull();
    expect(ids.decode(11)).toBeNull();
    expect(ids.encode(3, 0)).toBe(0);
    expect(ids.encode(2, -1)).toBe(0);
    expect(new PickIds().decode(1)).toBeNull();
  });

  it('never writes an id the RGB8 target cannot hold', () => {
    const ids = new PickIds([{ seriesIndex: 0, dataIndex: MAX_PICK_ID + 5 }]);
    expect(ids.encode(0, MAX_PICK_ID - 1)).toBe(MAX_PICK_ID);
    expect(ids.encode(0, MAX_PICK_ID)).toBe(0);
  });

  it('marks write the table id into each instance (float32 keeps it exact)', () => {
    const device = {} as GpuDevice;
    const ids = new PickIds([...series(0, 5), ...series(1, 100_000)]);
    const sprite = new SpriteMark(device);
    sprite.pickIds = ids;
    const spec = (sprite as unknown as { attributes: { floatsPerInstance: number; write: (...a: unknown[]) => void } }).attributes;
    const f = new Float32Array(spec.floatsPerInstance);
    const s: SpriteAttrs = { x: 0, y: 0, z: 0, size: 4, color: [1, 0, 0, 1] };
    const item: MarkItem<SpriteAttrs> = { key: 'k', seriesIndex: 1, dataIndex: 99_999, value: s };
    spec.write(f, new Uint32Array(f.buffer), 0, s, s, item, 0);
    expect(ids.decode(f[spec.floatsPerInstance - 1])).toEqual({ seriesIndex: 1, dataIndex: 99_999 });

    const box = new BoxMark(device);
    box.pickIds = ids;
    const bspec = (box as unknown as { attributes: { floatsPerInstance: number; write: (...a: unknown[]) => void } }).attributes;
    const g = new Float32Array(bspec.floatsPerInstance);
    const b: BoxAttrs = { x: 0, z: 0, y0: 0, height: 1, width: 1, depth: 1, color: [1, 0, 0, 1] };
    bspec.write(g, new Uint32Array(g.buffer), 0, b, b, { key: 'b', seriesIndex: 0, dataIndex: 4, value: b }, 0);
    expect(ids.decode(g[bspec.floatsPerInstance - 1])).toEqual({ seriesIndex: 0, dataIndex: 4 });
  });
});
