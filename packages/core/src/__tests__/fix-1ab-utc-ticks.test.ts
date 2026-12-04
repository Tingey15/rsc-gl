import { vi } from 'vitest';

// Run in a zone west of UTC so UTC midnight falls on the previous local day.
vi.hoisted(() => {
  process.env.TZ = 'America/Los_Angeles';
});

import { describe, expect, it } from 'vitest';
import { getFormatter } from '../format/format';
import { createScale } from '../scales/scales';
import { lineSeries } from '../series/line';
import { renderToSVGString } from '../svg/ssr';

describe('UTC time axes label in UTC', () => {
  it('the test zone is in effect', () => {
    expect(new Date(Date.UTC(2024, 0, 1)).getDate()).toBe(31);
  });

  it('timeTick with timeZone UTC gives the UTC day and month', () => {
    const f = getFormatter('en-US');
    const jan1 = Date.UTC(2024, 0, 1);
    expect(f.timeTick(jan1, 'day', 'UTC')).toEqual(['1', 'Jan']);
    expect(f.timeTick(jan1, 'month', 'UTC')).toEqual(['Jan', '2024']);
    expect(f.timeTick(jan1, 'quarter', 'UTC')).toEqual(['Q1', '2024']);
    expect(f.timeTick(jan1, 'year', 'UTC')).toEqual(['2024', '']);
    expect(f.timeTick(Date.UTC(2024, 0, 1, 5), 'hour', 'UTC')[0]).toBe('5 AM');
  });

  it('local time labels are unchanged without a time zone', () => {
    const f = getFormatter('en-US');
    const jan1 = Date.UTC(2024, 0, 1);
    expect(f.timeTick(jan1, 'day')).toEqual(['31', 'Dec']);
    expect(f.timeTick(jan1, 'quarter')).toEqual(['Q4', '2023']);
  });

  it('a utc x axis renders UTC tick labels', () => {
    const times = [0, 1, 2, 3, 4].map((i) => Date.UTC(2024, 0, 1 + i));
    const svg = renderToSVGString(
      { xAxis: [{ scaleType: 'utc', data: times, granularity: 'day' }], yAxis: [{}], series: [{ type: 'line', data: [0, 1, 2, 3, 4] } as never] },
      { series: [lineSeries], width: 600, height: 300 },
    );
    expect(svg).toMatch(/>Jan</);
    expect(svg).not.toMatch(/>Dec</);
    expect(svg).not.toMatch(/>31</);
  });
});

describe('stepped time ticks stay aligned across DST', () => {
  const hours = (utc: boolean, start: number, end: number) => {
    const s = createScale({ type: utc ? 'utc' : 'time', domain: [start, end], range: [0, 1000], domainLimit: 'strict' });
    return s;
  };

  it('every-3-hour local ticks in July land on multiples of 3', async () => {
    const { timeTickInterval } = await import('../scales/scales');
    const s = hours(false, new Date(2024, 6, 10).getTime(), new Date(2024, 6, 11).getTime());
    const ticks = s.ticks(timeTickInterval('hour', false, 3)).map((v) => new Date(v as number).getHours());
    expect(ticks.length).toBeGreaterThan(6);
    for (const h of ticks) expect(h % 3).toBe(0);
  });

  it('every-15-minute and every-10-second ticks land on multiples', async () => {
    const { timeTickInterval } = await import('../scales/scales');
    const t0 = new Date(2024, 6, 10, 9, 7).getTime();
    const m = hours(false, t0, t0 + 3 * 36e5).ticks(timeTickInterval('minute', false, 15)).map((v) => new Date(v as number).getMinutes());
    expect(m.length).toBeGreaterThan(4);
    for (const x of m) expect(x % 15).toBe(0);
    const sec = hours(false, t0 + 3e3, t0 + 2 * 6e4).ticks(timeTickInterval('second', false, 10)).map((v) => new Date(v as number).getSeconds());
    for (const x of sec) expect(x % 10).toBe(0);
  });

  it('utc 3-hour ticks use UTC hours', async () => {
    const { timeTickInterval } = await import('../scales/scales');
    const s = hours(true, Date.UTC(2024, 6, 10), Date.UTC(2024, 6, 11));
    const ticks = s.ticks(timeTickInterval('hour', true, 3)).map((v) => new Date(v as number).getUTCHours());
    expect(ticks).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 0]);
  });
});
