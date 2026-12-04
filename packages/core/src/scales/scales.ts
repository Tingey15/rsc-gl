import {
  scaleBand,
  scaleLinear,
  scaleLog,
  scalePoint,
  scalePow,
  scaleSqrt,
  scaleSymlog,
  scaleTime,
  scaleUtc,
  type ScaleBand,
  type ScaleContinuousNumeric,
  type ScalePoint,
} from 'd3-scale';
import {
  timeDay,
  timeHour,
  timeMinute,
  timeMonth,
  timeSecond,
  timeWeek,
  timeYear,
  utcDay,
  utcHour,
  utcMinute,
  utcMonth,
  utcSecond,
  utcWeek,
  utcYear,
  type CountableTimeInterval,
  type TimeInterval,
} from 'd3-time';
import { minOf, maxOf } from '../data/extent';
import type { TimeGranularity } from '../format/format';
import { resolveTimeZone, wallToInstant, zonedTickInterval, zoneIntervals } from './timezone';

export type ScaleType = 'band' | 'point' | 'linear' | 'log' | 'symlog' | 'pow' | 'sqrt' | 'time' | 'utc';
export type DomainValue = number | string | Date;
export type DomainLimit = 'nice' | 'strict' | ((min: number, max: number) => { min: number; max: number });

export const isOrdinal = (t: ScaleType): t is 'band' | 'point' => t === 'band' || t === 'point';
export const isTimeScale = (t: ScaleType) => t === 'time' || t === 'utc';

/**
 * Unified scale wrapper. Continuous scales map numbers (or dates) to pixels;
 * ordinal scales map categories to the start of their band (band) or the
 * point position (point).
 */
export interface ChartScale {
  readonly type: ScaleType;
  map(value: DomainValue): number;
  /** Band width in px (0 for non-band scales). */
  bandwidth(): number;
  /** Step between categories in px (ordinal only). */
  step(): number;
  domain(): DomainValue[];
  range(): [number, number];
  /** Tick values: a target count, or (time scales) a d3 time interval. */
  ticks(count?: number | TimeInterval): DomainValue[];
  /** Pixel to domain value. Ordinal scales return the nearest category. */
  invert(px: number): DomainValue | undefined;
  /** Index of the category nearest `px` (ordinal only). */
  invertIndex(px: number): number;
  /** Underlying d3 scale (escape hatch). */
  readonly raw: unknown;
  /**
   * Time scales: the IANA zone that ticks are laid out in ('UTC' for utc
   * scales by default); undefined for the local zone and for other scales.
   */
  readonly timeZone?: string;
  /**
   * Broken axes: the ranges this scale skips (inside its domain, ascending, merged). Each takes a fixed
   * number of pixels; the scale is piecewise linear and not affine. Undefined when nothing is skipped.
   */
  readonly breaks?: ReadonlyArray<ScaleBreak>;
}

/** A skipped range of a broken scale (see `ChartScale.breaks`). */
export interface ScaleBreak {
  from: number;
  to: number;
  /** Pixels the break takes. */
  gap: number;
}

export interface ScaleOptions {
  type: ScaleType;
  domain: DomainValue[];
  range: [number, number];
  /** Band: inner padding ratio. Point: padding ratio. */
  paddingInner?: number;
  paddingOuter?: number;
  /** Continuous: nice / strict / custom domain limiting. */
  domainLimit?: DomainLimit;
  min?: number | Date;
  max?: number | Date;
  reverse?: boolean;
  /** symlog constant / pow exponent */
  constant?: number;
  exponent?: number;
  tickNumber?: number;
  /**
   * Time scales: IANA zone for tick and nice-domain calendar boundaries
   * (e.g. 'America/New_York'). Default: local time for 'time', UTC for 'utc'.
   * An unknown name warns once and keeps the default.
   */
  timeZone?: string;
  /** Ranges to skip (linear and time scales): see `ChartScale.breaks`. `gap` defaults to 12 px. */
  breaks?: ReadonlyArray<{ from: number | Date; to: number | Date; gap?: number }>;
}

/** The zone a time scale lays its ticks out in: the option if valid, else 'UTC' for utc scales and local (undefined) otherwise. */
export function scaleTimeZone(type: ScaleType, timeZone?: string): string | undefined {
  if (!isTimeScale(type)) return undefined;
  return resolveTimeZone(timeZone) ?? (type === 'utc' ? 'UTC' : undefined);
}

export function createScale(o: ScaleOptions): ChartScale {
  const range: [number, number] = o.reverse ? [o.range[1], o.range[0]] : o.range;
  if (o.type === 'band') {
    const s = scaleBand<string>()
      .domain(o.domain.map(String))
      .range(range)
      .paddingInner(o.paddingInner ?? 0.2)
      .paddingOuter(o.paddingOuter ?? (o.paddingInner ?? 0.2) / 2);
    return wrapOrdinal('band', s);
  }
  if (o.type === 'point') {
    const s = scalePoint<string>()
      .domain(o.domain.map(String))
      .range(range)
      .padding(o.paddingOuter ?? 0.5);
    return wrapOrdinal('point', s);
  }

  // Time scales in a named zone (other than UTC) take their tick intervals from that zone.
  const zone = scaleTimeZone(o.type, o.timeZone);
  const zoned = zone !== undefined && zone !== 'UTC' ? zone : undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let s: any;
  switch (zone === 'UTC' ? 'utc' : o.type) {
    case 'log':
      s = scaleLog();
      break;
    case 'symlog':
      s = scaleSymlog().constant(o.constant ?? 1) as unknown as ScaleContinuousNumeric<number, number>;
      break;
    case 'pow':
      s = scalePow().exponent(o.exponent ?? 2);
      break;
    case 'sqrt':
      s = scaleSqrt();
      break;
    case 'time':
      s = scaleTime();
      break;
    case 'utc':
      s = scaleUtc();
      break;
    default:
      s = scaleLinear();
  }
  const log = o.type === 'log';
  // Log extents only see positive values (zero and negatives have no logarithm); with none, show 1..10.
  const nums = o.domain.map((v) => (v instanceof Date ? v.getTime() : Number(v))).filter((v) => Number.isFinite(v) && (!log || v > 0));
  let lo = nums.length ? minOf(nums) : log ? 1 : 0;
  let hi = nums.length ? maxOf(nums) : log ? 10 : 1;
  if (o.max !== undefined && (!log || +o.max > 0)) hi = +o.max;
  // A log axis asked to start at zero or below starts at 1 (or a decade under the top).
  if (o.min !== undefined) lo = log && +o.min <= 0 ? Math.min(1, hi / 10) : +o.min;
  // Never reverse a log domain (reversing is the `reverse` option's job).
  if (log && lo > hi) [lo, hi] = o.max !== undefined ? [hi / 10, hi] : [lo, lo * 10];
  if (lo === hi) {
    if (isTimeScale(o.type)) {
      lo -= 864e5;
      hi += 864e5;
    } else if (o.type === 'log') {
      lo = lo / 10;
      hi = hi * 10;
    } else {
      const pad = Math.abs(lo) * 0.1 || 1;
      lo -= o.min !== undefined ? 0 : pad;
      hi += o.max !== undefined ? 0 : pad;
    }
  }
  (s as ScaleContinuousNumeric<number, number>).domain([lo, hi]).range(range);
  const limit = o.domainLimit ?? 'nice';
  if (typeof limit === 'function') {
    const r = limit(lo, hi);
    (s as ScaleContinuousNumeric<number, number>).domain([r.min, r.max]);
  } else if (limit === 'nice') {
    const count = o.tickNumber ?? 5;
    const niceBy = zoned ? (zonedTickInterval(lo, hi, count, zoned) ?? count) : count;
    const [a, b] = ((s as ScaleContinuousNumeric<number, number>).copy() as unknown as { nice(c: unknown): { domain(): number[] } }).nice(niceBy).domain();
    // Respect explicit min/max while still rounding the free end.
    (s as ScaleContinuousNumeric<number, number>).domain([o.min !== undefined ? lo : +a, o.max !== undefined ? hi : +b]);
  }
  const out = wrapContinuous(o.type, s as ScaleContinuousNumeric<number, number>, zone);
  return o.breaks?.length && (o.type === 'linear' || isTimeScale(o.type)) ? wrapBroken(out, o.breaks, zone) : out;
}

/** Default pixels a break of a broken axis takes. */
export const DEFAULT_BREAK_GAP = 12;

/** One straight piece of a broken scale: domain `[d0, d1]` maps to pixels `[p0, p1]`. */
interface Piece {
  d0: number;
  d1: number;
  p0: number;
  p1: number;
  /** A skipped range (squeezed into its gap). */
  gap: boolean;
}

/**
 * The active breaks of a scale: inside the domain, ascending, overlapping ones merged (the widest gap wins).
 * @internal Exported for tests.
 */
export function activeBreaks(breaks: ReadonlyArray<{ from: number | Date; to: number | Date; gap?: number }>, lo: number, hi: number): ScaleBreak[] {
  const list = breaks
    .map((b) => {
      const a = +b.from;
      const z = +b.to;
      return { from: Math.max(lo, Math.min(a, z)), to: Math.min(hi, Math.max(a, z)), gap: Math.max(0, b.gap ?? DEFAULT_BREAK_GAP) };
    })
    .filter((b) => Number.isFinite(b.from) && Number.isFinite(b.to) && b.to > b.from)
    .sort((a, b) => a.from - b.from);
  const out: ScaleBreak[] = [];
  for (const b of list) {
    const last = out[out.length - 1];
    if (last && b.from <= last.to) {
      last.to = Math.max(last.to, b.to);
      last.gap = Math.max(last.gap, b.gap);
    } else out.push({ ...b });
  }
  // A break covering the whole domain leaves nothing to draw: ignore them all.
  return out.length === 1 && out[0].from <= lo && out[0].to >= hi ? [] : out;
}

/**
 * A piecewise linear scale over `base` (a linear or time scale) that skips the given ranges: each break
 * takes its gap in pixels and the kept ranges share the rest in proportion to their spans. Values below
 * or above the domain extend the first or last kept piece. Ticks are computed per kept piece (counts in
 * proportion to its length) and never fall strictly inside a break.
 */
function wrapBroken(base: ChartScale, breaks: NonNullable<ScaleOptions['breaks']>, zone?: string): ChartScale {
  const s = base.raw as ScaleContinuousNumeric<number, number>;
  const d = base.domain().map(Number);
  const lo = d[0];
  const hi = d[d.length - 1];
  if (!(lo < hi)) return base;
  const active = activeBreaks(breaks, lo, hi);
  if (!active.length) return base;
  const [r0, r1] = base.range();
  const dir = r1 >= r0 ? 1 : -1;
  const length = Math.abs(r1 - r0);
  const gaps = active.reduce((a, b) => a + b.gap, 0);
  const kept = hi - lo - active.reduce((a, b) => a + (b.to - b.from), 0);
  // No room left for the kept ranges: draw the axis unbroken.
  if (kept <= 0 || length - gaps <= length * 0.1) return base;
  const k = (length - gaps) / kept;
  const pieces: Piece[] = [];
  let at = lo;
  let px = r0;
  const push = (d1: number, size: number, gap: boolean) => {
    pieces.push({ d0: at, d1, p0: px, p1: px + dir * size, gap });
    at = d1;
    px += dir * size;
  };
  for (const b of active) {
    if (b.from > at) push(b.from, (b.from - at) * k, false);
    push(b.to, b.gap, true);
  }
  if (hi > at) push(hi, (hi - at) * k, false);
  const keptPieces = pieces.filter((p) => !p.gap);
  const first = keptPieces[0];
  const last = keptPieces[keptPieces.length - 1];
  const lerp = (v: number, a0: number, a1: number, b0: number, b1: number) => (a1 === a0 ? b0 : b0 + ((v - a0) / (a1 - a0)) * (b1 - b0));
  const toNum = (v: DomainValue) => (v instanceof Date ? v.getTime() : typeof v === 'string' ? (isTimeScale(base.type) ? Date.parse(v) : Number(v)) : v);
  const map = (value: DomainValue): number => {
    const v = toNum(value);
    if (!Number.isFinite(v)) return Number.NaN;
    if (v <= first.d0) return lerp(v, first.d0, first.d1, first.p0, first.p1);
    if (v >= last.d1) return lerp(v, last.d0, last.d1, last.p0, last.p1);
    for (const p of pieces) if (v <= p.d1) return lerp(v, p.d0, p.d1, p.p0, p.p1);
    return lerp(v, last.d0, last.d1, last.p0, last.p1);
  };
  const invert = (pxv: number): number => {
    const t = (pxv - r0) * dir;
    const pos = (p: number) => (p - r0) * dir;
    if (t <= pos(first.p0)) return lerp(t, pos(first.p0), pos(first.p1), first.d0, first.d1);
    if (t >= pos(last.p1)) return lerp(t, pos(last.p0), pos(last.p1), last.d0, last.d1);
    for (const p of pieces) if (t <= pos(p.p1)) return lerp(t, pos(p.p0), pos(p.p1), p.d0, p.d1);
    return hi;
  };
  return {
    type: base.type,
    raw: s,
    timeZone: base.timeZone,
    breaks: active,
    map,
    bandwidth: () => 0,
    step: () => 0,
    domain: () => [lo, hi],
    range: () => [r0, r1],
    ticks(count: number | TimeInterval = 5) {
      const out: DomainValue[] = [];
      const seen = new Set<number>();
      for (const p of keptPieces) {
        const share = Math.abs(p.p1 - p.p0) / Math.max(1, length - gaps);
        const n: number | TimeInterval = typeof count === 'number' ? Math.max(1, Math.round(count * share)) : count;
        const piece = wrapContinuous(base.type, s.copy().domain([p.d0, p.d1]).range([p.p0, p.p1]), zone);
        for (const t of piece.ticks(n)) {
          const v = toNum(t);
          if (seen.has(v) || active.some((b) => v > b.from && v < b.to)) continue;
          seen.add(v);
          out.push(t);
        }
      }
      return out.sort((a, b) => toNum(a) - toNum(b));
    },
    invert,
    invertIndex: () => -1,
  };
}

function wrapOrdinal(type: 'band' | 'point', s: ScaleBand<string> | ScalePoint<string>): ChartScale {
  const domain = s.domain();
  return {
    type,
    raw: s,
    map: (v) => s(String(v instanceof Date ? v.getTime() : v)) ?? Number.NaN,
    bandwidth: () => s.bandwidth(),
    step: () => s.step(),
    domain: () => domain,
    range: () => s.range() as [number, number],
    ticks: () => domain,
    invertIndex(px) {
      if (domain.length === 0) return -1;
      const half = s.bandwidth() / 2;
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < domain.length; i++) {
        const d = Math.abs((s(domain[i]) ?? 0) + half - px);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    },
    invert(px) {
      const i = this.invertIndex(px);
      return i < 0 ? undefined : domain[i];
    },
  };
}

function wrapContinuous(type: ScaleType, s: ScaleContinuousNumeric<number, number>, zone?: string): ChartScale {
  const zoned = zone !== undefined && zone !== 'UTC' ? zone : undefined;
  return {
    type,
    raw: s,
    timeZone: zone,
    map: (v) => s(v instanceof Date ? v.getTime() : typeof v === 'string' ? (isTimeScale(type) ? Date.parse(v) : Number(v)) : v),
    bandwidth: () => 0,
    step: () => 0,
    domain: () => s.domain() as number[],
    range: () => s.range() as [number, number],
    ticks: (count = 5) => {
      // Intervals only apply to time scales; elsewhere fall back to the default count.
      if (typeof count !== 'number' && !isTimeScale(type)) count = 5;
      if (zoned && typeof count === 'number') {
        const d = s.domain() as number[];
        const interval = zonedTickInterval(+d[0], +d[d.length - 1], count, zoned);
        if (interval) return (s.ticks as unknown as (c: TimeInterval) => Date[])(interval) as unknown as DomainValue[];
      }
      const out = (s.ticks as (c: number | TimeInterval) => (number | Date)[])(count);
      return out as unknown as DomainValue[];
    },
    invert: (px) => {
      const v = s.invert(px) as number | Date;
      return v instanceof Date ? v.getTime() : v;
    },
    invertIndex: () => -1,
  };
}

const LOCAL_INTERVALS: Record<TimeGranularity, CountableTimeInterval> = {
  second: timeSecond,
  minute: timeMinute,
  hour: timeHour,
  day: timeDay,
  week: timeWeek,
  month: timeMonth,
  quarter: timeMonth,
  year: timeYear,
};
const UTC_INTERVALS: Record<TimeGranularity, CountableTimeInterval> = {
  second: utcSecond,
  minute: utcMinute,
  hour: utcHour,
  day: utcDay,
  week: utcWeek,
  month: utcMonth,
  quarter: utcMonth,
  year: utcYear,
};

/** Approximate length of one granularity step in ms. */
export const GRANULARITY_MS: Record<TimeGranularity, number> = {
  second: 1e3,
  minute: 6e4,
  hour: 36e5,
  day: 864e5,
  week: 6048e5,
  month: 2629746e3,
  quarter: 7889238e3,
  year: 31556952e3,
};

/**
 * The d3 time interval for a granularity (quarters are three months), taking
 * every `step`-th unit counted from 1970 (so months stay aligned to January).
 * `utc` selects UTC intervals; `timeZone` (an IANA name) selects that zone's
 * calendar instead and wins over `utc`.
 */
export function timeTickInterval(granularity: TimeGranularity, utc = false, step = 1, timeZone?: string): TimeInterval {
  const zone = resolveTimeZone(timeZone);
  if (zone === 'UTC') utc = true;
  else if (zone) return zonedTimeTickInterval(granularity, step, zone);
  const base = (utc ? UTC_INTERVALS : LOCAL_INTERVALS)[granularity] ?? (utc ? utcDay : timeDay);
  const k = Math.max(1, Math.floor(step)) * (granularity === 'quarter' ? 3 : 1);
  if (k === 1) return base;
  // Sub-day units keep to their field value (like d3's `every`): 3-hour ticks land on
  // 0, 3, 6, ... in the axis zone even when a DST shift sits between them and 1970.
  if (granularity === 'hour') return base.filter((d) => (utc ? d.getUTCHours() : d.getHours()) % k === 0);
  if (granularity === 'minute') return base.filter((d) => (utc ? d.getUTCMinutes() : d.getMinutes()) % k === 0);
  if (granularity === 'second') return base.filter((d) => (utc ? d.getUTCSeconds() : d.getSeconds()) % k === 0);
  // Longer units count from a fixed origin so steps stay even across month and year boundaries.
  const origin = new Date(utc ? Date.UTC(1970, 0, 1) : new Date(1970, 0, 1).getTime());
  return base.filter((d) => base.count(origin, d) % k === 0);
}

function zonedTimeTickInterval(granularity: TimeGranularity, step: number, zone: string): TimeInterval {
  const z = zoneIntervals(zone);
  const base = z[granularity] ?? z.day;
  const k = Math.max(1, Math.floor(step)) * (granularity === 'quarter' ? 3 : 1);
  if (k === 1) return base;
  // Sub-day units keep to the field on the zone's clock; longer units count from 1970-01-01 in the zone.
  if (granularity === 'hour' || granularity === 'minute' || granularity === 'second') return base.every(k)!;
  const origin = new Date(wallToInstant(Date.UTC(1970, 0, 1), zone));
  return base.filter((d) => base.count(origin, d) % k === 0);
}
