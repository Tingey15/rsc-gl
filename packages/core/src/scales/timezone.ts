import { timeInterval, timeMillisecond, type CountableTimeInterval, type TimeInterval } from 'd3-time';
import type { TimeGranularity } from '../format/format';

/**
 * Calendar arithmetic in an IANA time zone, built on Intl alone. A "wall"
 * time is the zone's clock reading stored as if it were UTC milliseconds
 * (read it back with the getUTC* methods).
 */

const UTC_NAMES = new Set(['UTC', 'Etc/UTC', 'Etc/UCT', 'UCT', 'Etc/GMT', 'GMT', 'Etc/GMT0', 'Etc/GMT+0', 'Etc/GMT-0', 'GMT0', 'GMT+0', 'GMT-0', 'Etc/Universal', 'Universal', 'Etc/Zulu', 'Zulu', 'Etc/Greenwich', 'Greenwich']);

const resolved = new Map<string, string | null>();
const warned = new Set<string>();

/**
 * The canonical name of an IANA time zone ('UTC' for every UTC alias), or
 * undefined when `name` is empty. An unknown name warns once and also gives
 * undefined, so callers fall back to their default zone.
 */
export function resolveTimeZone(name: unknown): string | undefined {
  if (name === undefined || name === null || name === '') return undefined;
  const key = String(name);
  let zone = resolved.get(key);
  if (zone === undefined) {
    try {
      if (typeof name !== 'string') throw new RangeError('not a string');
      zone = new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone;
      if (UTC_NAMES.has(zone)) zone = 'UTC';
    } catch {
      zone = null;
    }
    resolved.set(key, zone);
  }
  if (zone === null) {
    if (!warned.has(key)) {
      warned.add(key);
      console.warn(`[rsc-gl] unknown time zone "${key}"; using the default zone of the axis instead`);
    }
    return undefined;
  }
  return zone;
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>();
const offsetCache = new Map<string, Map<number, number>>();
const MAX_CACHED = 4096;

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      era: 'short',
    });
    partsFormatters.set(zone, f);
  }
  return f;
}

/**
 * Offset of `zone` from UTC at the instant `t`, in ms (local minus UTC):
 * -18e6 for New York in winter, 198e5 for Kolkata.
 */
export function zoneOffset(t: number, zone: string): number {
  if (zone === 'UTC' || !Number.isFinite(t)) return 0;
  const s = Math.floor(t / 1000) * 1000;
  let cache = offsetCache.get(zone);
  if (!cache) offsetCache.set(zone, (cache = new Map()));
  const hit = cache.get(s);
  if (hit !== undefined) return hit;
  let y = 1970;
  let mo = 1;
  let d = 1;
  let h = 0;
  let mi = 0;
  let sec = 0;
  let bc = false;
  for (const p of partsFormatter(zone).formatToParts(s)) {
    switch (p.type) {
      case 'year':
        y = Number(p.value);
        break;
      case 'month':
        mo = Number(p.value);
        break;
      case 'day':
        d = Number(p.value);
        break;
      case 'hour':
        h = Number(p.value) % 24;
        break;
      case 'minute':
        mi = Number(p.value);
        break;
      case 'second':
        sec = Number(p.value);
        break;
      case 'era':
        bc = /^B/i.test(p.value);
        break;
    }
  }
  const w = new Date(0);
  w.setUTCFullYear(bc ? 1 - y : y, mo - 1, d);
  w.setUTCHours(h, mi, sec, 0);
  const off = w.getTime() - s;
  if (cache.size >= MAX_CACHED) cache.clear();
  cache.set(s, off);
  return off;
}

/** The zone's clock reading at instant `t`, as UTC-field milliseconds. */
export const wallTime = (t: number, zone: string): number => t + zoneOffset(t, zone);

/**
 * The instant at which the zone's clock reads `wall`. A reading skipped by a
 * spring-forward change moves forward by the size of the gap (02:30 becomes
 * 03:30); a reading that occurs twice (fall-back) gives the earlier instant.
 * This matches what `new Date(y, m, d, h)` does in the local zone.
 */
export function wallToInstant(wall: number, zone: string): number {
  if (zone === 'UTC') return wall;
  const before = zoneOffset(wall - 864e5, zone);
  const after = zoneOffset(wall + 864e5, zone);
  if (before === after) return wall - before;
  const tBefore = wall - before;
  const tAfter = wall - after;
  const validBefore = zoneOffset(tBefore, zone) === before;
  const validAfter = zoneOffset(tAfter, zone) === after;
  if (validBefore && validAfter) return Math.min(tBefore, tAfter);
  if (validBefore) return tBefore;
  if (validAfter) return tAfter;
  // In the gap: read the clock with the offset in force before the change.
  return tBefore;
}

const mod = (a: number, b: number) => ((a % b) + b) % b;

/** Fixed-length unit (second, minute, hour): floors on the zone's clock, steps in real time. */
function fixedInterval(zone: string, unit: number, field: (w: Date) => number): CountableTimeInterval {
  return timeInterval(
    (d) => {
      const t = +d;
      d.setTime(t - mod(wallTime(t, zone), unit));
    },
    (d, step) => d.setTime(+d + step * unit),
    (a, b) => (+b - +a) / unit,
    (d) => field(new Date(wallTime(+d, zone))),
  ) as CountableTimeInterval;
}

/** Calendar unit (day, week, month, year): floors and steps on the zone's clock. */
function calendarInterval(
  zone: string,
  floorWall: (w: Date) => void,
  stepWall: (w: Date, step: number) => void,
  countWall: (a: Date, b: Date) => number,
  field?: (w: Date) => number,
): CountableTimeInterval {
  const wallDate = (d: Date) => new Date(wallTime(+d, zone));
  return timeInterval(
    (d) => {
      const w = wallDate(d);
      floorWall(w);
      d.setTime(wallToInstant(+w, zone));
    },
    (d, step) => {
      const w = wallDate(d);
      stepWall(w, step);
      d.setTime(wallToInstant(+w, zone));
    },
    (a, b) => countWall(wallDate(a), wallDate(b)),
    field ? (d) => field(wallDate(d)) : undefined,
  ) as CountableTimeInterval;
}

const midnight = (w: Date) => w.setUTCHours(0, 0, 0, 0);
const dayNumber = (w: Date) => Math.floor(Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate()) / 864e5);

function buildIntervals(zone: string): Record<TimeGranularity, CountableTimeInterval> {
  const second = fixedInterval(zone, 1e3, (w) => w.getUTCSeconds());
  const minute = fixedInterval(zone, 6e4, (w) => w.getUTCMinutes());
  const hour = fixedInterval(zone, 36e5, (w) => w.getUTCHours());
  const day = calendarInterval(
    zone,
    midnight,
    (w, step) => w.setUTCDate(w.getUTCDate() + step),
    (a, b) => dayNumber(b) - dayNumber(a),
    (w) => w.getUTCDate() - 1,
  );
  // Weeks start on Sunday, like the local and UTC week intervals.
  const week = calendarInterval(
    zone,
    (w) => {
      w.setUTCDate(w.getUTCDate() - w.getUTCDay());
      midnight(w);
    },
    (w, step) => w.setUTCDate(w.getUTCDate() + step * 7),
    (a, b) => Math.round((dayNumber(b) - dayNumber(a)) / 7),
  );
  const month = calendarInterval(
    zone,
    (w) => {
      w.setUTCDate(1);
      midnight(w);
    },
    (w, step) => w.setUTCMonth(w.getUTCMonth() + step),
    (a, b) => (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth(),
    (w) => w.getUTCMonth(),
  );
  const year = calendarInterval(
    zone,
    (w) => {
      w.setUTCMonth(0, 1);
      midnight(w);
    },
    (w, step) => w.setUTCFullYear(w.getUTCFullYear() + step),
    (a, b) => b.getUTCFullYear() - a.getUTCFullYear(),
    (w) => w.getUTCFullYear(),
  );
  return { second, minute, hour, day, week, month, quarter: month, year };
}

const intervalCache = new Map<string, Record<TimeGranularity, CountableTimeInterval>>();

/** Second, minute, hour, day, week (Sunday), month and year intervals in `zone`. */
export function zoneIntervals(zone: string): Record<TimeGranularity, CountableTimeInterval> {
  let r = intervalCache.get(zone);
  if (!r) intervalCache.set(zone, (r = buildIntervals(zone)));
  return r;
}

const SECOND = 1e3;
const MINUTE = 6e4;
const HOUR = 36e5;
const DAY = 864e5;
const WEEK = 6048e5;
const MONTH = DAY * 30;
const YEAR = DAY * 365;

/** A round step (1, 2 or 5 times a power of ten) giving about `count` steps over the span. */
function niceStep(start: number, stop: number, count: number): number {
  const raw = Math.abs(stop - start) / Math.max(1, count);
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const power = Math.floor(Math.log10(raw));
  const error = raw / 10 ** power;
  const factor = error >= Math.sqrt(50) ? 10 : error >= Math.sqrt(10) ? 5 : error >= Math.sqrt(2) ? 2 : 1;
  return factor * 10 ** power;
}

/**
 * The tick interval for about `count` ticks over [start, stop] in `zone`,
 * chosen from the same ladder as the local and UTC time scales (1, 5, 15, 30
 * seconds and minutes; 1, 3, 6, 12 hours; 1, 2 days; weeks; 1, 3 months;
 * years). Hour and minute steps keep to their clock field, so 3-hour ticks
 * read 0:00, 3:00, 6:00 on the zone's clock.
 */
export function zonedTickInterval(start: number, stop: number, count: number, zone: string): TimeInterval | null {
  const z = zoneIntervals(zone);
  const ladder: [CountableTimeInterval, number, number][] = [
    [z.second, 1, SECOND],
    [z.second, 5, 5 * SECOND],
    [z.second, 15, 15 * SECOND],
    [z.second, 30, 30 * SECOND],
    [z.minute, 1, MINUTE],
    [z.minute, 5, 5 * MINUTE],
    [z.minute, 15, 15 * MINUTE],
    [z.minute, 30, 30 * MINUTE],
    [z.hour, 1, HOUR],
    [z.hour, 3, 3 * HOUR],
    [z.hour, 6, 6 * HOUR],
    [z.hour, 12, 12 * HOUR],
    [z.day, 1, DAY],
    [z.day, 2, 2 * DAY],
    [z.week, 1, WEEK],
    [z.month, 1, MONTH],
    [z.month, 3, 3 * MONTH],
    [z.year, 1, YEAR],
  ];
  const lo = Math.min(start, stop);
  const hi = Math.max(start, stop);
  const target = (hi - lo) / Math.max(1, count);
  let i = 0;
  while (i < ladder.length && ladder[i][2] <= target) i++;
  if (i === ladder.length) return z.year.every(Math.max(1, Math.round(niceStep(lo / YEAR, hi / YEAR, count))));
  if (i === 0) return timeMillisecond.every(Math.max(1, niceStep(lo, hi, count)));
  const [interval, step] = ladder[target / ladder[i - 1][2] < ladder[i][2] / target ? i - 1 : i];
  return interval.every(step);
}
