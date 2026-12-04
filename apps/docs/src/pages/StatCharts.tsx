import type { ComponentType, ReactNode } from 'react';
import ViolinDemo from '../demos/stat/ViolinDemo';
import ViolinSrc from '../demos/stat/ViolinDemo.tsx?raw';
import RidgelineDemo from '../demos/stat/RidgelineDemo';
import RidgelineSrc from '../demos/stat/RidgelineDemo.tsx?raw';
import HexbinDemo from '../demos/stat/HexbinDemo';
import HexbinSrc from '../demos/stat/HexbinDemo.tsx?raw';
import ContourDemo from '../demos/stat/ContourDemo';
import ContourSrc from '../demos/stat/ContourDemo.tsx?raw';
import CalendarDemo from '../demos/stat/CalendarDemo';
import CalendarSrc from '../demos/stat/CalendarDemo.tsx?raw';
import ParallelDemo from '../demos/stat/ParallelDemo';
import ParallelSrc from '../demos/stat/ParallelDemo.tsx?raw';
import MarimekkoDemo from '../demos/stat/MarimekkoDemo';
import MarimekkoSrc from '../demos/stat/MarimekkoDemo.tsx?raw';
import LollipopDemo from '../demos/stat/LollipopDemo';
import LollipopSrc from '../demos/stat/LollipopDemo.tsx?raw';
import DumbbellDemo from '../demos/stat/DumbbellDemo';
import DumbbellSrc from '../demos/stat/DumbbellDemo.tsx?raw';
import SlopeDemo from '../demos/stat/SlopeDemo';
import SlopeSrc from '../demos/stat/SlopeDemo.tsx?raw';
import { Demo, H2, Page, PropsTable, inline, type PropRow } from '../components/docs';

interface Section {
  heading: string;
  text: ReactNode;
  title: string;
  code: string;
  C: ComponentType;
  rows?: PropRow[];
  apiLabel?: string;
}

function statPage(title: string, lede: string, sections: Section[]) {
  return function StatPage() {
    return (
      <Page title={title} lede={lede}>
        {sections.map((s) => (
          <section key={s.title}>
            <H2>{s.heading}</H2>
            <p>{inline(s.text)}</p>
            <Demo title={s.title} code={s.code}>
              <s.C />
            </Demo>
            {s.rows && <PropsTable rows={s.rows} label={s.apiLabel ?? `${s.heading} options`} headers={['Option', 'Type', 'Description']} />}
          </section>
        ))}
      </Page>
    );
  };
}

const colorRows: PropRow[] = [
  { name: 'colorScheme', type: 'string', default: "'viridis'", description: 'Sequential ramp (`blues`, `greens`, `magma`, any palette name).' },
  { name: 'colorScale', type: "'linear' | 'sqrt' | 'log'", default: "'linear'", description: 'How values map to the ramp; `log` and `sqrt` bring out small values.' },
  { name: 'colorDomain', type: '[min, max]', description: 'Fixed ends of the ramp (the legend follows).' },
];

const distributionRows: PropRow[] = [
  { name: 'data', type: '{ category, value }[]', description: 'One row per value (see `dimension` / `metric`), or one row per category holding an array of values. `groupBy` adds side-by-side groups.' },
  { name: 'bandwidth', type: "number | 'silverman' | 'scott'", default: "'silverman'", description: 'Kernel width in value units, or a rule of thumb.' },
  { name: 'kernel', type: "'gaussian' | 'epanechnikov'", default: "'gaussian'", description: 'Kernel shape.' },
  { name: 'samples / cut', type: 'number / number', default: '80 / 2', description: 'Points along each curve, and how far (in bandwidths) it runs past the data; `cut: 0` trims at the data.' },
];

export const DistributionsPage = statPage(
  'Violin & ridgeline',
  'Distributions per category as kernel density curves: mirrored violins with an inner box or quartile lines, or ridgelines stacked down the chart. Curves open out from their center line (violins) or rise from their baseline (ridges).',
  [
    {
      heading: 'Violin',
      text: 'Each category gets a density estimate (Gaussian kernel, Silverman bandwidth by default) drawn as a mirrored shape, with a box from the first to the third quartile, whiskers at 1.5×IQR and a dot at the median. Switch the inner marks or lay the violins on their side. The tooltip lists count, median, IQR and range; screen readers hear the same plus the skew.',
      title: 'ViolinDemo.tsx',
      code: ViolinSrc,
      C: ViolinDemo,
      rows: [
        ...distributionRows,
        { name: 'layout', type: "'vertical' | 'horizontal'", default: "'vertical'", description: 'Categories along x (vertical) or y (horizontal).' },
        { name: 'inner', type: "'box' | 'quartiles' | 'none'", default: "'box'", description: 'Box with whiskers, lines at the quartiles, or nothing.' },
        { name: 'showMedian', type: 'boolean', default: 'true', description: 'Median dot (box) or solid median line (quartiles).' },
        { name: 'scale', type: "'width' | 'area' | 'count'", default: "'width'", description: 'Every violin full width; equal areas on one density scale; or areas scaled by count.' },
        { name: 'side', type: "'both' | 'start' | 'end'", default: "'both'", description: 'Draw half violins.' },
        { name: 'violinWidth / fillOpacity', type: 'number / number', default: '0.9 / 0.55', description: 'Width as a share of the band, and fill opacity.' },
      ],
    },
    {
      heading: 'Ridgeline',
      text: 'The same density curves, one per category down a band y axis, overlapping by `overlap` steps (a joy plot). Each ridge takes a palette color with a legend entry that hides it; `showMedian` adds a tick at each median. The first category sits on top, with room above it for its ridge.',
      title: 'RidgelineDemo.tsx',
      code: RidgelineSrc,
      C: RidgelineDemo,
      rows: [
        ...distributionRows,
        { name: 'overlap', type: 'number', default: '1.6', description: 'Height of the tallest ridge in category steps (above 1 they overlap).' },
        { name: 'scale', type: "'height' | 'area'", default: "'height'", description: 'Every ridge equally tall, or one density scale so ridges compare by area.' },
        { name: 'colorByCategory / fillOpacity / showMedian', type: 'boolean / number / boolean', default: 'true / 0.85 / false', description: 'Palette color per ridge, fill opacity, median tick.' },
      ],
    },
  ],
);

export const DensityPage = statPage(
  'Hexbin & contour',
  'Two ways to show where tens of thousands of x / y points concentrate when a scatter plot turns into a blob: hexagonal bins colored by count, and contours of a 2D kernel density (or of any grid of values).',
  [
    {
      heading: 'Hexbin',
      text: 'Points are counted into a hexagonal grid in data space (constant time per point, no per-point objects with `x` / `y` arrays), each hexagon a GPU mesh colored along a sequential ramp with a gradient legend. Hover looks the hexagon up directly from the pointer, however many there are. `aggregate: "sum" | "mean"` colors by a value instead of the count.',
      title: 'HexbinDemo.tsx',
      code: HexbinSrc,
      C: HexbinDemo,
      rows: [
        { name: 'data | x, y', type: 'rows | ArrayLike<number>', description: 'Rows with `xField` / `yField` (default `x` / `y`), or raw arrays for large data.' },
        { name: 'bins / binsY', type: 'number / number', default: '20 / bins × 0.77', description: 'Hexagons across the x extent, and rows across the y extent (the default draws regular hexagons on a 3:2 plot).' },
        { name: 'radius', type: '[dx, dy]', description: 'Explicit column and row spacing in data units.' },
        { name: 'aggregate / valueField / values', type: "'count' | 'sum' | 'mean'", default: "'count'", description: 'What a hexagon shows.' },
        { name: 'minCount / gap / sizeByValue', type: 'number / number / boolean', default: '1 / 1 / false', description: 'Hide sparse hexagons, px gap between them, area by value.' },
        { name: 'domainX / domainY', type: '[min, max]', description: 'Bin only this range.' },
        ...colorRows,
      ],
    },
    {
      heading: 'Contour / 2D density',
      text: 'Points are spread onto a grid and blurred with a separable Gaussian (a 2D kernel density). Lines come from marching squares, with saddle cells resolved by their center value; filled bands use the same chords, so lines and fills agree. Pass `grid` to contour your own values (a function, a terrain, a heat field). Hover reads the value under the pointer and names its band.',
      title: 'ContourDemo.tsx',
      code: ContourSrc,
      C: ContourDemo,
      rows: [
        { name: 'data | x, y | grid', type: 'rows | arrays | { values, width, height, x0, x1, y0, y1 }', description: 'Points for a density estimate, or a row-major grid of values (row 0 at `y0`).' },
        { name: 'thresholds', type: 'number | number[]', default: '10', description: 'About this many nice levels, or the exact levels.' },
        { name: 'fill / lines', type: 'boolean / boolean', default: 'true / true', description: 'Filled bands and level lines.' },
        { name: 'bandwidth / gridSize', type: 'number | [bx, by] / number | [nx, ny]', default: 'Silverman / 64', description: 'Kernel width in data units and grid resolution.' },
        { name: 'weightField', type: 'string', description: 'Weights each point in the density.' },
        { name: 'lineWidth / lineColor / fillOpacity', type: 'number / color / number', default: '1 / auto / 0.9', description: 'Line and fill styling.' },
        ...colorRows,
      ],
    },
  ],
);

export const CalendarPage = statPage(
  'Calendar heatmap',
  'One cell per day in week columns and weekday rows, a block per year, colored along a sequential ramp. Cells pop in as a sweep through the year.',
  [
    {
      heading: 'Calendar',
      text: 'Days are placed from calendar fields, never by adding milliseconds, so daylight saving changes and leap years cannot shift a cell. Date-only strings (`2025-03-09`) name that day in every time zone; other dates are read in local time, or in UTC with `utc: true`. Several rows on one day combine with `aggregate`. Arrow keys move between days, ↑ / ↓ between weekdays.',
      title: 'CalendarDemo.tsx',
      code: CalendarSrc,
      C: CalendarDemo,
      rows: [
        { name: 'data', type: '{ date, value }[]', description: 'Dates as Date objects, epoch ms or ISO strings (see `dimension` / `metric`).' },
        { name: 'utc', type: 'boolean', default: 'false', description: 'Read timestamps in UTC instead of local time.' },
        { name: 'weekStart', type: '0–6', default: '0', description: 'First weekday of each column (0 Sunday, 1 Monday).' },
        { name: 'aggregate', type: "'sum' | 'mean' | 'min' | 'max' | 'count' | 'last'", default: "'sum'", description: 'How rows on one day combine.' },
        { name: 'years', type: 'number[]', description: 'Years to show (default: every year with data).' },
        { name: 'cellGap / cellRadius', type: 'number / number', default: '2 / 2', description: 'Cell spacing and corners in px.' },
        { name: 'showEmpty / emptyColor', type: 'boolean / color', default: 'true', description: 'Days without data.' },
        { name: 'showMonthLabels / showWeekdayLabels / showYearLabels', type: 'boolean', default: 'true', description: 'Labels around the grid.' },
        ...colorRows,
      ],
    },
  ],
);

export const ParallelPage = statPage(
  'Parallel coordinates',
  'One vertical axis per dimension, each with its own scale, and every row a line through its values: how many variables relate at once. Lines fan out from the first axis on entry.',
  [
    {
      heading: 'Parallel coordinates',
      text: 'Numeric fields get nice linear axes (`min` / `max` / `reverse` per dimension); text fields get evenly spaced categories. Color by a text field to get one series per category, with legend entries that hide and show them, or by a numeric field for a gradient. Each row is one GPU mesh, so hovering a line highlights that row and fades the rest; the axes are drawn on the overlay and appear in SVG export.',
      title: 'ParallelDemo.tsx',
      code: ParallelSrc,
      C: ParallelDemo,
      rows: [
        { name: 'dimensions', type: '(string | { field, label, type, min, max, reverse, categories, numberFormat })[]', description: 'Axes, left to right (default: every field of the first row).' },
        { name: 'colorBy', type: 'string', description: 'Numbers color along `colorScheme`; text splits the rows into series.' },
        { name: 'labelField', type: 'string', description: 'Names each row in tooltips and for screen readers.' },
        { name: 'curve', type: "'linear' | 'smooth'", default: "'linear'", description: 'Straight segments or smooth curves between axes.' },
        { name: 'lineWidth / lineOpacity / nice', type: 'number / number / boolean', default: '1.5 / 0.55 / true', description: 'Line styling and nice axis ends.' },
      ],
    },
  ],
);

export const MarimekkoPage = statPage(
  'Marimekko',
  'Variable-width 100% stacked columns: each column is as wide as its share of the grand total, and each segment as tall as its share of the column, so every rectangle’s area is its share of everything.',
  [
    {
      heading: 'Marimekko',
      text: 'Rows of `{ category, segment, value }` become one series per segment (legend entries hide segments, and the columns re-normalize). Labels show each segment’s share of its column; the category names and their share of the total sit under the columns.',
      title: 'MarimekkoDemo.tsx',
      code: MarimekkoSrc,
      C: MarimekkoDemo,
      rows: [
        { name: 'dimension / segmentField / metric', type: 'string', default: "'category' / 'segment' / 'value'", description: 'Field names.' },
        { name: 'segmentLabel', type: "'percent' | 'value' | 'both' | 'none'", default: "'percent'", description: 'Text inside rectangles that fit.' },
        { name: 'sort', type: "'none' | 'desc'", default: "'none'", description: 'Widest column first.' },
        { name: 'gap / cornerRadius', type: 'number / number', default: '2 / 0', description: 'Column gap and corners in px.' },
        { name: 'showAxis / showCategoryLabels', type: 'boolean', default: 'true', description: 'Percent ticks and column labels.' },
      ],
    },
  ],
);

export const ComparisonsPage = statPage(
  'Lollipop, dumbbell & slope',
  'Compact comparisons built from stems, dots and rules: lollipops (a lighter bar chart), dumbbells (two values per category) and slope charts (each row from a before to an after column).',
  [
    {
      heading: 'Lollipop',
      text: 'A stem from the baseline and a dot at each value; stems grow and dots rise from the baseline. Supports `groupBy` (side by side), horizontal layout and value labels.',
      title: 'LollipopDemo.tsx',
      code: LollipopSrc,
      C: LollipopDemo,
      rows: [
        { name: 'layout', type: "'vertical' | 'horizontal'", default: "'vertical'", description: 'Stem direction.' },
        { name: 'dotSize / stemWidth / baseline', type: 'number', default: '11 / 2 / 0', description: 'Dot diameter, stem width (px), and the value stems start from.' },
        { name: 'showValues', type: 'boolean', default: 'false', description: 'Value past each dot.' },
      ],
    },
    {
      heading: 'Dumbbell',
      text: 'Two dots per category joined by a rule; the second dot slides out of the first on entry. Each end has its own legend entry (which hides it) and color, and the tooltip shows the change.',
      title: 'DumbbellDemo.tsx',
      code: DumbbellSrc,
      C: DumbbellDemo,
      rows: [
        { name: 'startField / endField', type: 'string', default: "'start' / 'end'", description: 'The two values of each row.' },
        { name: 'startLabel / endLabel / startColor / endColor', type: 'string / color', description: 'Legend names and colors of the two ends.' },
        { name: 'layout', type: "'horizontal' | 'vertical'", default: "'horizontal'", description: 'Categories down the y axis (default) or across x.' },
        { name: 'sort', type: "'none' | 'ascending' | 'descending'", default: "'none'", description: 'Order categories by the second value.' },
        { name: 'dotSize / ruleWidth / showValues', type: 'number / number / boolean', default: '12 / 3 / false', description: 'Styling and value labels.' },
      ],
    },
    {
      heading: 'Slope',
      text: 'Each row is a line between two columns with "label value" at both ends; labels are spread apart so close values do not overlap. Lines start level and tilt into place. Color per row or by direction (up / down).',
      title: 'SlopeDemo.tsx',
      code: SlopeSrc,
      C: SlopeDemo,
      rows: [
        { name: 'labelField / startField / endField', type: 'string', default: "'label' / 'start' / 'end'", description: 'Field names.' },
        { name: 'startLabel / endLabel', type: 'string', default: "'Before' / 'After'", description: 'Column names (the x axis categories).' },
        { name: 'colorBy / upColor / downColor', type: "'row' | 'direction' / color", default: "'row'", description: 'Palette color per row, or green / red by direction.' },
        { name: 'lineWidth / dotSize / showLabels', type: 'number / number / boolean', default: '2 / 8 / true', description: 'Styling and end labels.' },
      ],
    },
  ],
);
