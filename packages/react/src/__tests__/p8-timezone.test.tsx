import { describe, expect, it } from 'vitest';
import { __compile as compile } from '../children/Chart';
import { Axis, Line } from '../children/components';

const rows = [
  { datetime: Date.UTC(2024, 2, 9), value: 1 },
  { datetime: Date.UTC(2024, 2, 11), value: 3 },
];

describe('children API: axis time zone', () => {
  it('passes timeZone through to the compiled time axis', () => {
    const c = compile({
      data: rows,
      children: (
        <>
          <Axis position="bottom" labelFormat="time" granularity="day" timeZone="America/New_York" />
          <Axis position="left" />
          <Line dimension="datetime" metric="value" />
        </>
      ),
    });
    expect(c.options.xAxis?.[0].timeZone).toBe('America/New_York');
    expect(c.options.xAxis?.[0].scaleType).toBe('time');
    expect(c.options.yAxis?.[0].timeZone).toBeUndefined();
  });
});
