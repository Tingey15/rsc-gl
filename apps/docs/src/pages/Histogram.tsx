import BasicDemo from '../demos/histogram/BasicDemo';
import BasicSrc from '../demos/histogram/BasicDemo.tsx?raw';
import StackedGroupsDemo from '../demos/histogram/StackedGroupsDemo';
import StackedGroupsSrc from '../demos/histogram/StackedGroupsDemo.tsx?raw';
import DensityCurveDemo from '../demos/histogram/DensityCurveDemo';
import DensityCurveSrc from '../demos/histogram/DensityCurveDemo.tsx?raw';
import CumulativeDemo from '../demos/histogram/CumulativeDemo';
import CumulativeSrc from '../demos/histogram/CumulativeDemo.tsx?raw';
import MillionValuesDemo from '../demos/histogram/MillionValuesDemo';
import MillionValuesSrc from '../demos/histogram/MillionValuesDemo.tsx?raw';
import TwoDimensionalDemo from '../demos/histogram/TwoDimensionalDemo';
import TwoDimensionalSrc from '../demos/histogram/TwoDimensionalDemo.tsx?raw';
import ComposableDemo from '../demos/histogram/ComposableDemo';
import ComposableSrc from '../demos/histogram/ComposableDemo.tsx?raw';
import { withBase } from '../base';
import { chartPage } from './MoreCharts';

export const HistogramPage = chartPage(
  'Histogram',
  'The distribution of raw values. Pass numbers, a typed array or rows; the chart bins them, draws one GPU rect per bin, and animates when the bins change.',
  [
    {
      title: 'BasicDemo.tsx',
      code: BasicSrc,
      C: BasicDemo,
      text: 'Without `bins`, a rule picks the bin count. Switch rules to see the bars slide and resize to the new edges.',
    },
    {
      title: 'StackedGroupsDemo.tsx',
      code: StackedGroupsSrc,
      C: StackedGroupsDemo,
      text: '`groupBy` splits the values into groups that share bin edges, stacked or overlaid at 60% opacity. Click the legend to hide a group.',
    },
    {
      title: 'DensityCurveDemo.tsx',
      code: DensityCurveSrc,
      C: DensityCurveDemo,
      text: "`normalize: 'density'` scales the bars so their area is 1, and `densityCurve` overlays a Gaussian kernel density estimate.",
    },
    {
      title: 'CumulativeDemo.tsx',
      code: CumulativeSrc,
      C: CumulativeDemo,
      text: 'Explicit, uneven bin edges with cumulative shares: each bar shows the fraction of values up to its right edge.',
    },
    {
      title: 'MillionValuesDemo.tsx',
      code: MillionValuesSrc,
      C: MillionValuesDemo,
      text: 'One million values in a Float64Array, re-binned on every slider move with a tight typed-array loop, then animated.',
    },
    {
      title: 'TwoDimensionalDemo.tsx',
      code: TwoDimensionalSrc,
      C: TwoDimensionalDemo,
      text: (
        <>
          A 2D histogram bins pairs of values (here age and income) into a grid and colors each cell by its count, like a heatmap on numeric axes. Use{' '}
          <code>Histogram2DChart</code>, or <code>{'<Histogram metric yMetric>'}</code> in <code>{'<Chart>'}</code>. Log or square-root colors bring out sparse
          cells. Seen from above, it is exactly the 3D histogram: see <a href={withBase('/features/2d-to-3d')}>2D → 3D</a>. Large inputs can be counted on the
          GPU: <code>binning: 'auto'</code> (the default) uses a WebGPU compute shader from 250,000 values when the renderer can compute (<code>'gpu'</code> whenever it
          can, <code>'cpu'</code> never), with exactly the same counts as the CPU. The same binning is available on its own as <code>binPoints2D</code>, which the{' '}
          <a href={withBase('/showcase')}>showcase density map</a> uses to re-bin millions of points on every pan.
        </>
      ),
    },
    {
      title: 'ComposableDemo.tsx',
      code: ComposableSrc,
      C: ComposableDemo,
      text: 'The same chart with the composable API: a `<Histogram>` mark inside `<Chart>`.',
    },
  ],
  [
    {
      name: 'data',
      type: 'number[] | Float64Array | rows',
      description: 'Raw values, or rows read with `metric` (default `value`) or `dataKey` (the dataset).',
    },
    { name: 'bins', type: 'number | number[]', description: 'Bin count, or explicit bin edges.' },
    {
      name: 'binMethod',
      type: "'sturges' | 'scott' | 'freedman-diaconis' | 'sqrt'",
      default: "'sturges'",
      description: 'Rule for the bin count when `bins` is not a number.',
    },
    {
      name: 'domain / nice',
      type: '[min, max] / boolean',
      description: 'Range to bin (values outside are ignored). Nice edges are on unless a domain is set.',
    },
    { name: 'binGap', type: 'number', default: '1', description: 'Gap between bins in px.' },
    {
      name: 'normalize',
      type: "'count' | 'percent' | 'density'",
      default: "'count'",
      description: 'Bar heights. Stacked shares are of the total of all groups.',
    },
    { name: 'cumulative', type: 'boolean', default: 'false', description: 'Each bin adds up the bins to its left.' },
    { name: 'groupBy / layout', type: "string / 'overlay' | 'stacked'", default: "'overlay'", description: 'Grouped distributions.' },
    { name: 'densityCurve', type: 'boolean | { bandwidth, color, width, points }', description: 'Kernel density line in the bar units.' },
    { name: 'borderRadius / binFormat', type: 'number / NumberFormat', description: 'Top corner radius; number format of bin edges in tooltips.' },
  ],
);
