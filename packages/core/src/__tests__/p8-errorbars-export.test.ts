import { expect, it } from 'vitest';
import { exportRows } from '../data/export';
import { barSeries } from '../series/bar';
import { scatterSeries } from '../series/scatter';
import type { NormalizeContext } from '../series/types';

const nctx = (): NormalizeContext => {
  let i = 0;
  return { axisData: () => undefined, nextColor: () => '#000', scheme: 'light', nextIndex: () => i++, isHidden: () => false };
};

it('exports interval columns (wide and long formats, typed-array scatter)', () => {
  const b = barSeries.normalize({ type: 'bar', label: 'Sales', data: [{ c: 'A', v: 10, e: 2 }, { c: 'B', v: 5, e: 1 }], dimension: 'c', metric: 'v', errorY: 'e' }, nctx());
  const c = barSeries.normalize({ type: 'bar', label: 'Cost', data: [{ c: 'A', v: 3 }], dimension: 'c', metric: 'v' }, nctx());
  const all = [...b, ...c];
  barSeries.process!(all);
  expect(exportRows(all, null)).toEqual({ columns: ['Category', 'Sales', 'Sales low', 'Sales high', 'Cost'], rows: [['A', 10, 8, 12, 3], ['B', 5, 4, 6, null]] });
  const s = scatterSeries.normalize({ type: 'scatter', label: 'P', data: [{ x: 1, y: 2, ex: 0.5 }], errorX: 'ex', errorY: 1 }, nctx());
  expect(exportRows(s, null)).toEqual({ columns: ['Series', 'Label', 'Value', 'X low', 'X high', 'Low', 'High'], rows: [['P', 1, 2, 0.5, 1.5, 1, 3]] });
  const t = scatterSeries.normalize({ type: 'scatter', label: 'T', positions: new Float32Array([1, 2]), errorY: 1 }, nctx());
  expect(exportRows(t, null)).toEqual({ columns: ['Series', 'Label', 'Value', 'Low', 'High'], rows: [['T', 1, 2, 1, 3]] });
});
