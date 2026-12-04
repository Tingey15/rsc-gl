import { vi } from 'vitest';

// Run in a zone that differs from every zone under test, so local time never hides a mistake.
vi.hoisted(() => {
  process.env.TZ = 'Asia/Tokyo';
});

import { afterEach, describe, expect, it } from 'vitest';
import { scaleUtc } from 'd3-scale';
import { getFormatter } from '../format/format';
import { createScale, timeTickInterval } from '../scales/scales';
import { resolveTimeZone, wallTime, wallToInstant, zoneOffset } from '../scales/timezone';
import { axisTimeZone } from '../components/axes';
import { buildScene } from '../chart/scene';
import { exportRows, timeCell } from '../data/export';
import { lineSeries } from '../series/line';
import { getTheme } from '../theme/theme';
import type { ChartOptions } from '../types';

const NY = 'America/New_York';
const LON = 'Europe/London';
const AKL = 'Pacific/Auckland';
const H = 36e5;
const f = getFormatter('en-US');

/** Wall-clock fields of an instant in a zone. */
const fields = (t: number, zone: string) => {
  const w = new Date(wallTime(t, zone));
  return { y: w.getUTCFullYear(), mo: w.getUTCMonth(), d: w.getUTCDate(), h: w.getUTCHours(), mi: w.getUTCMinutes(), s: w.getUTCSeconds() };
};
const nums = (v: unknown[]) => v.map((x) => +(x as number | Date));
const diffs = (v: number[]) => v.slice(1).map((x, i) => x - v[i]);

function scene(xAxis: ChartOptions['xAxis'], times: number[], width = 800) {
  const theme = getTheme('light');
  return buildScene({
    options: { xAxis, yAxis: [{}], series: [{ type: 'line', data: times.map((_, i) => i) } as never] },
    defs: new Map([[lineSeries.type, lineSeries as never]]),
    width,
    height: 300,
    theme,
    formatter: f,
    measure: (t) => t.length * 7,
    hidden: new Set(),
  });
}

describe('zone offsets', () => {
  it('the test zone is in effect', () => {
    expect(new Date(Date.UTC(2024, 0, 1)).getHours()).toBe(9);
  });

  it('reads standard, daylight, half-hour and quarter-hour offsets', () => {
    expect(zoneOffset(Date.UTC(2024, 0, 15), NY)).toBe(-5 * H);
    expect(zoneOffset(Date.UTC(2024, 6, 15), NY)).toBe(-4 * H);
    expect(zoneOffset(Date.UTC(2024, 6, 15), LON)).toBe(H);
    expect(zoneOffset(Date.UTC(2024, 0, 15), LON)).toBe(0);
    expect(zoneOffset(Date.UTC(2024, 0, 15), 'Asia/Kolkata')).toBe(5.5 * H);
    expect(zoneOffset(Date.UTC(2024, 0, 15), 'Asia/Kathmandu')).toBe(5.75 * H);
    expect(zoneOffset(Date.UTC(2024, 0, 15), AKL)).toBe(13 * H);
    expect(zoneOffset(Date.UTC(2024, 6, 15), AKL)).toBe(12 * H);
    expect(zoneOffset(Date.UTC(2024, 6, 15), 'UTC')).toBe(0);
  });

  it('switches offset at the exact transition instant', () => {
    // New York springs forward at 07:00 UTC on 10 March 2024 and falls back at 06:00 UTC on 3 November.
    expect(zoneOffset(Date.UTC(2024, 2, 10, 7) - 1, NY)).toBe(-5 * H);
    expect(zoneOffset(Date.UTC(2024, 2, 10, 7), NY)).toBe(-4 * H);
    expect(zoneOffset(Date.UTC(2024, 10, 3, 6) - 1, NY)).toBe(-4 * H);
    expect(zoneOffset(Date.UTC(2024, 10, 3, 6), NY)).toBe(-5 * H);
  });

  it('maps wall times back to instants through gaps and overlaps', () => {
    // 02:30 does not exist on the spring-forward day: it moves to 03:30 EDT.
    expect(wallToInstant(Date.UTC(2024, 2, 10, 2, 30), NY)).toBe(Date.UTC(2024, 2, 10, 7, 30));
    // 01:30 happens twice on the fall-back day: the earlier one (EDT) wins.
    expect(wallToInstant(Date.UTC(2024, 10, 3, 1, 30), NY)).toBe(Date.UTC(2024, 10, 3, 5, 30));
    expect(wallToInstant(Date.UTC(2024, 0, 1), 'Asia/Kolkata')).toBe(Date.UTC(2023, 11, 31, 18, 30));
  });

  it('canonicalizes names and UTC aliases', () => {
    expect(resolveTimeZone('america/new_york')).toBe(NY);
    expect(resolveTimeZone('Etc/UTC')).toBe('UTC');
    expect(resolveTimeZone('utc')).toBe('UTC');
    expect(resolveTimeZone(undefined)).toBeUndefined();
    expect(resolveTimeZone('')).toBeUndefined();
  });
});

describe('day and hour ticks across daylight-saving changes', () => {
  const zoned = (zone: string, start: number, end: number) => createScale({ type: 'time', timeZone: zone, domain: [start, end], range: [0, 1000], domainLimit: 'strict' });

  it('New York day ticks sit on local midnight with a 23-hour and a 25-hour day', () => {
    const spring = nums(zoned(NY, Date.UTC(2024, 2, 8, 5), Date.UTC(2024, 2, 12, 3)).ticks(timeTickInterval('day', false, 1, NY)));
    expect(spring.map((t) => fields(t, NY).h)).toEqual([0, 0, 0, 0]);
    expect(spring.map((t) => fields(t, NY).d)).toEqual([8, 9, 10, 11]);
    expect(diffs(spring)).toEqual([24 * H, 24 * H, 23 * H]);
    const fall = nums(zoned(NY, Date.UTC(2024, 10, 2, 4), Date.UTC(2024, 10, 5, 5)).ticks(timeTickInterval('day', false, 1, NY)));
    expect(fall.map((t) => fields(t, NY).h)).toEqual([0, 0, 0, 0]);
    expect(diffs(fall)).toEqual([24 * H, 25 * H, 24 * H]);
  });

  it('London day ticks sit on local midnight across both changes', () => {
    const spring = nums(zoned(LON, Date.UTC(2024, 2, 30), Date.UTC(2024, 3, 1, 22)).ticks(timeTickInterval('day', false, 1, LON)));
    expect(spring.map((t) => fields(t, LON).h)).toEqual([0, 0, 0]);
    expect(diffs(spring)).toEqual([24 * H, 23 * H]);
    const fall = nums(zoned(LON, Date.UTC(2024, 9, 25, 23), Date.UTC(2024, 9, 28, 1)).ticks(timeTickInterval('day', false, 1, LON)));
    expect(fall.map((t) => fields(t, LON).h)).toEqual([0, 0, 0]);
    expect(diffs(fall)).toEqual([24 * H, 25 * H]);
  });

  it('hour ticks skip the missing hour and show the repeated hour twice, one real hour apart', () => {
    const spring = nums(zoned(NY, Date.UTC(2024, 2, 10, 5), Date.UTC(2024, 2, 10, 9)).ticks(timeTickInterval('hour', false, 1, NY)));
    expect(diffs(spring).every((d) => d === H)).toBe(true);
    expect(spring.map((t) => f.timeTick(t, 'hour', NY)[0])).toEqual(['12 AM', '1 AM', '3 AM', '4 AM', '5 AM']);
    const fall = nums(zoned(NY, Date.UTC(2024, 10, 3, 4), Date.UTC(2024, 10, 3, 8)).ticks(timeTickInterval('hour', false, 1, NY)));
    expect(diffs(fall).every((d) => d === H)).toBe(true);
    expect(fall.map((t) => f.timeTick(t, 'hour', NY)[0])).toEqual(['12 AM', '1 AM', '1 AM', '2 AM', '3 AM']);
    expect(new Set(fall).size).toBe(fall.length);
  });

  it('stepped and automatic hour ticks keep to the zone clock across the change', () => {
    const s = zoned(NY, Date.UTC(2024, 10, 2, 16), Date.UTC(2024, 10, 3, 16));
    const every3 = nums(s.ticks(timeTickInterval('hour', false, 3, NY)));
    for (const t of every3) expect(fields(t, NY).h % 3).toBe(0);
    expect(new Set(every3).size).toBe(every3.length);
    const auto = nums(s.ticks(8));
    for (const t of auto) {
      expect(fields(t, NY).mi).toBe(0);
      expect(fields(t, NY).h % 3).toBe(0);
    }
  });

  it('half-hour zones put hour ticks on the local hour', () => {
    const k = 'Asia/Kolkata';
    const ticks = nums(zoned(k, Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 1, 6)).ticks(timeTickInterval('hour', false, 1, k)));
    for (const t of ticks) {
      expect(new Date(t).getUTCMinutes()).toBe(30);
      expect(fields(t, k).mi).toBe(0);
    }
    expect(f.timeTick(ticks[0], 'hour', k)[0]).toBe('6 AM');
    const days = nums(zoned(k, Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 5)).ticks(5));
    for (const t of days) expect(fields(t, k)).toMatchObject({ h: 0, mi: 0 });
  });
});

describe('month and year ticks in Pacific/Auckland', () => {
  it('month ticks land on the first of the month at local midnight', () => {
    const s = createScale({ type: 'time', timeZone: AKL, domain: [Date.UTC(2024, 0, 10), Date.UTC(2024, 11, 20)], range: [0, 1000], domainLimit: 'strict' });
    const months = nums(s.ticks(timeTickInterval('month', false, 1, AKL)));
    expect(months.map((t) => fields(t, AKL).mo)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    for (const t of months) expect(fields(t, AKL)).toMatchObject({ d: 1, h: 0, mi: 0 });
    // 1 May 2024 NZST (+12) is 30 April 12:00 UTC; 1 October NZDT (+13) is 30 September 11:00 UTC.
    expect(months).toContain(Date.UTC(2024, 3, 30, 12));
    expect(months).toContain(Date.UTC(2024, 8, 30, 11));
    const quarters = nums(s.ticks(timeTickInterval('quarter', false, 1, AKL)));
    expect(quarters.map((t) => fields(t, AKL).mo)).toEqual([3, 6, 9]);
    expect(quarters.map((t) => f.timeTick(t, 'quarter', AKL)[0])).toEqual(['Q2', 'Q3', 'Q4']);
  });

  it('year ticks land on 1 January local midnight (the previous day in UTC)', () => {
    const s = createScale({ type: 'time', timeZone: AKL, domain: [Date.UTC(2019, 5, 1), Date.UTC(2024, 5, 1)], range: [0, 1000], domainLimit: 'strict' });
    const years = nums(s.ticks(5));
    expect(years.map((t) => fields(t, AKL).y)).toEqual([2020, 2021, 2022, 2023, 2024]);
    for (const t of years) {
      expect(fields(t, AKL)).toMatchObject({ mo: 0, d: 1, h: 0 });
      expect(new Date(t).getUTCDate()).toBe(31);
    }
    expect(years.map((t) => f.timeTick(t, 'year', AKL)[0])).toEqual(['2020', '2021', '2022', '2023', '2024']);
  });

  it('a nice domain rounds to local calendar boundaries', () => {
    const s = createScale({ type: 'time', timeZone: AKL, domain: [Date.UTC(2024, 0, 10, 5), Date.UTC(2024, 5, 20)], range: [0, 1000] });
    const [a, b] = s.domain().map(Number);
    expect(fields(a, AKL)).toMatchObject({ d: 1, h: 0 });
    expect(fields(b, AKL)).toMatchObject({ d: 1, h: 0 });
  });
});

describe('UTC is unchanged', () => {
  const span: [number, number] = [Date.UTC(2024, 2, 1, 3), Date.UTC(2024, 3, 20)];
  const d3 = nums(scaleUtc().domain(span).ticks(8));

  it('utc scales tick exactly as before, with or without timeZone UTC', () => {
    expect(nums(createScale({ type: 'utc', domain: span, range: [0, 1], domainLimit: 'strict' }).ticks(8))).toEqual(d3);
    expect(nums(createScale({ type: 'utc', timeZone: 'UTC', domain: span, range: [0, 1], domainLimit: 'strict' }).ticks(8))).toEqual(d3);
    expect(nums(createScale({ type: 'time', timeZone: 'Etc/UTC', domain: span, range: [0, 1], domainLimit: 'strict' }).ticks(8))).toEqual(d3);
    expect(createScale({ type: 'utc', domain: span, range: [0, 1] }).timeZone).toBe('UTC');
    expect(createScale({ type: 'time', domain: span, range: [0, 1] }).timeZone).toBeUndefined();
  });

  it('a timeZone on a utc scale overrides UTC', () => {
    const s = createScale({ type: 'utc', timeZone: NY, domain: span, range: [0, 1], domainLimit: 'strict' });
    expect(s.timeZone).toBe(NY);
    for (const t of nums(s.ticks(timeTickInterval('day', true, 1, NY)))) expect(fields(t, NY).h).toBe(0);
  });

  it('axisTimeZone: option, then UTC for utc scales, then local', () => {
    expect(axisTimeZone({ timeZone: NY }, 'time')).toBe(NY);
    expect(axisTimeZone({}, 'utc')).toBe('UTC');
    expect(axisTimeZone({}, 'time')).toBeUndefined();
  });
});

describe('invalid zone names', () => {
  afterEach(() => vi.restoreAllMocks());

  it('fall back to the default zone and warn once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const span: [number, number] = [Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 8)];
    const local = nums(createScale({ type: 'time', domain: span, range: [0, 1], domainLimit: 'strict' }).ticks(6));
    const bad = createScale({ type: 'time', timeZone: 'Mars/Olympus_Mons', domain: span, range: [0, 1], domainLimit: 'strict' });
    expect(bad.timeZone).toBeUndefined();
    expect(nums(bad.ticks(6))).toEqual(local);
    const badUtc = createScale({ type: 'utc', timeZone: 'Mars/Olympus_Mons', domain: span, range: [0, 1], domainLimit: 'strict' });
    expect(badUtc.timeZone).toBe('UTC');
    expect(axisTimeZone({ timeZone: 'Mars/Olympus_Mons' }, 'time')).toBeUndefined();
    scene([{ scaleType: 'time', timeZone: 'Mars/Olympus_Mons', data: span }], span);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('Mars/Olympus_Mons');
  });
});

describe('ticks and labels agree', () => {
  it('a zoned axis labels its day ticks with the local day across a DST change', () => {
    const times = [Date.UTC(2024, 2, 8, 5), Date.UTC(2024, 2, 14, 4)];
    const sc = scene([{ scaleType: 'time', timeZone: NY, data: times, granularity: 'day' }], times);
    const x = sc.cartesian!.xAxes[0];
    expect(x.ticks.map((t) => t.label)).toEqual(['8', '9', '10', '11', '12', '13', '14']);
    for (const t of x.ticks) expect(fields(Number(t.value), NY).h).toBe(0);
    expect(x.ticks[0].sub).toBe('Mar');
  });

  it('automatic ticks get labels that match their zone fields', () => {
    for (const zone of [NY, LON, 'Asia/Kolkata', AKL]) {
      const times = [Date.UTC(2024, 9, 26, 12), Date.UTC(2024, 10, 4, 12)];
      const x = scene([{ scaleType: 'time', timeZone: zone, data: times }], times).cartesian!.xAxes[0];
      expect(x.granularity).toBe('day');
      expect(x.ticks.length).toBeGreaterThan(2);
      for (const t of x.ticks) {
        const fl = fields(Number(t.value), zone);
        expect(fl.h).toBe(0);
        expect(t.label).toBe(String(fl.d));
      }
    }
  });

  it('tooltip text (also used by axis hover and screen reader descriptions) is in the axis zone', () => {
    const times = [Date.UTC(2024, 10, 3, 5, 30), Date.UTC(2024, 10, 3, 6, 30)];
    const x = scene([{ scaleType: 'time', timeZone: NY, data: times, granularity: 'hour' }], times).cartesian!.xAxes[0];
    expect(x.format(times[0], 'tooltip')).toMatch(/Nov 3, 2024.*1:30\sAM/);
    expect(x.format(times[1], 'tooltip')).toMatch(/Nov 3, 2024.*1:30\sAM/);
    const utc = scene([{ scaleType: 'utc', data: times, granularity: 'hour' }], times).cartesian!.xAxes[0];
    expect(utc.format(times[0], 'tooltip')).toMatch(/5:30\sAM/);
  });

  it('data exports write times with the axis zone offset', () => {
    expect(timeCell(Date.UTC(2024, 2, 10, 6), NY)).toBe('2024-03-10T01:00:00.000-05:00');
    expect(timeCell(Date.UTC(2024, 2, 10, 8), NY)).toBe('2024-03-10T04:00:00.000-04:00');
    expect(timeCell(Date.UTC(2024, 0, 1), 'Asia/Kolkata')).toBe('2024-01-01T05:30:00.000+05:30');
    expect(timeCell(Date.UTC(2024, 0, 1), 'UTC')).toBe('2024-01-01T00:00:00.000Z');
    const times = [Date.UTC(2024, 2, 10, 6), Date.UTC(2024, 2, 10, 8)];
    const sc = scene([{ scaleType: 'time', timeZone: NY, data: times }], times);
    const xa = sc.cartesian!.xAxes[0];
    const ctx = { xAxis: () => xa, yAxis: () => sc.cartesian!.yAxes[0] } as never;
    const { rows } = exportRows(sc.all, ctx);
    expect(rows.map((r) => r[0])).toEqual(['2024-03-10T01:00:00.000-05:00', '2024-03-10T04:00:00.000-04:00']);
    const plain = scene([{ scaleType: 'time', data: times }], times);
    const px = plain.cartesian!.xAxes[0];
    expect(exportRows(plain.all, { xAxis: () => px, yAxis: () => plain.cartesian!.yAxes[0] } as never).rows[0][0]).toBe('2024-03-10T06:00:00.000Z');
  });
});

describe('time label granularity follows the tick step', () => {
  it('hourly ticks are labelled as hours whatever the tick count', async () => {
    const { inferGranularity } = await import('../format/format');
    const H = 3600e3;
    expect(inferGranularity(6 * H, 7, H)).toBe('hour');
    expect(inferGranularity(6 * H, 6, H)).toBe('hour');
    expect(inferGranularity(10 * 24 * H, 10, 24 * H)).toBe('day');
    // Without a step the old span / count rule applies.
    expect(inferGranularity(6 * H, 7)).toBe('minute');
  });
});
