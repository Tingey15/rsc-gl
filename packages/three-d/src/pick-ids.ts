/** Largest id an RGB8 pick target holds (24 bits; also the largest integer a float32 carries exactly). */
export const MAX_PICK_ID = 0xffffff;

/**
 * Maps (seriesIndex, dataIndex) to the ids the GPU pick pass writes, and back. Each series gets
 * a base offset sized by its largest data index, so the whole 24-bit range is shared across
 * series (a single series can hold 16.7M items instead of 65,536). Id 0 means "nothing".
 */
export class PickIds {
  /** Series indices in ascending order of their base. */
  private readonly series: number[] = [];
  /** First id of each series (exclusive: the series' data index 0 encodes as base + 1). */
  private readonly bases: number[] = [];
  private readonly baseOf = new Map<number, number>();
  /** Number of ids in use. */
  readonly size: number;

  /** Builds the table from every (seriesIndex, dataIndex) the pick pass may draw. */
  constructor(items: Iterable<{ seriesIndex: number; dataIndex: number }> = []) {
    const extent = new Map<number, number>();
    for (const it of items) {
      if (it.seriesIndex < 0 || it.dataIndex < 0) continue;
      const n = it.dataIndex + 1;
      if (n > (extent.get(it.seriesIndex) ?? 0)) extent.set(it.seriesIndex, n);
    }
    let base = 0;
    for (const si of [...extent.keys()].sort((a, b) => a - b)) {
      this.series.push(si);
      this.bases.push(base);
      this.baseOf.set(si, base);
      base += extent.get(si)!;
    }
    this.size = base;
  }

  /** The id for an item, or 0 when it is not pickable (unknown series, negative index, out of range). */
  encode(seriesIndex: number, dataIndex: number): number {
    const base = this.baseOf.get(seriesIndex);
    if (base === undefined || dataIndex < 0) return 0;
    const id = base + dataIndex + 1;
    return id <= MAX_PICK_ID ? id : 0;
  }

  /** The item an id stands for, or null for 0 / unknown ids. */
  decode(id: number): { seriesIndex: number; dataIndex: number } | null {
    if (!(id > 0) || id > this.size) return null;
    // Last series whose base is below the id.
    let lo = 0;
    let hi = this.bases.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.bases[mid] < id) lo = mid;
      else hi = mid - 1;
    }
    if (lo < 0 || lo >= this.bases.length) return null;
    return { seriesIndex: this.series[lo], dataIndex: id - this.bases[lo] - 1 };
  }

  /** Reads an id from an RGBA8 pixel of the pick target. */
  static fromPixel(px: ArrayLike<number>): number {
    return px[0] + px[1] * 256 + px[2] * 65536;
  }

  /** The RGB8 bytes an id is written as (the shaders' encoding, for tests). */
  static toPixel(id: number): [number, number, number] {
    return [id % 256, Math.floor(id / 256) % 256, Math.floor(id / 65536)];
  }
}
