import WaffleDemo from '../demos/waffle/WaffleDemo';
import WaffleSrc from '../demos/waffle/WaffleDemo.tsx?raw';
import WaffleUnitsDemo from '../demos/waffle/WaffleUnitsDemo';
import WaffleUnitsSrc from '../demos/waffle/WaffleUnitsDemo.tsx?raw';
import WaffleArcDemo from '../demos/waffle/WaffleArcDemo';
import WaffleArcSrc from '../demos/waffle/WaffleArcDemo.tsx?raw';
import WaffleShapesDemo from '../demos/waffle/WaffleShapesDemo';
import WaffleShapesSrc from '../demos/waffle/WaffleShapesDemo.tsx?raw';
import WaffleEntrancesDemo from '../demos/waffle/WaffleEntrancesDemo';
import WaffleEntrancesSrc from '../demos/waffle/WaffleEntrancesDemo.tsx?raw';
import { withBase } from '../base';
import { Callout, Demo, H2, Page, PropsTable } from '../components/docs';
import { CodeBlock } from '../components/highlight';

export function WafflePage() {
  return (
    <Page
      title="Waffle"
      lede="Part-to-whole as a grid of cells: each cell is one unit (1% by default), so shares read as counts. One shared waffle, a waffle per category, unit bars, a half arc (parliament chart), a circle or clusters; unit charts, goals, exact partial cells, and entrances of its own."
    >
      <H2>Waffle</H2>
      <p>
        Switch the layout and every cell flies to its new place. The legend shows each share and hides categories (their cells are handed back); hover a cell
        to light up its whole category.
      </p>
      <Demo title="WaffleDemo.tsx" code={WaffleSrc}>
        <WaffleDemo />
      </Demo>
      <CodeBlock
        code={`<WaffleChart
  series={[{
    data: [{ label: 'Search', value: 38 }, { label: 'Social', value: 24 }, ...],
    rows: 10, columns: 10,          // 100 cells: 1 cell = 1% of the total
    layout: 'grid',                 // 'grid' | 'multiples' | 'bars' | 'arc' | 'circle' | 'clusters'
    fillDirection: 'row', origin: 'top-left', snake: false,
    cellShape: 'rounded',           // 'square' | 'rounded' | 'circle'
  }]}
/>`}
      />

      <H2>Units, goals and exact shares</H2>
      <p>
        <code>unit</code> turns the waffle into a unit chart (the grid grows to fit), <code>total</code> measures progress toward a goal (the rest stays
        empty), and <code>partialCells</code> draws fractions as part of a cell instead of rounding. Whole cells use largest-remainder rounding by default, so
        the cells always add up.
      </p>
      <Demo title="WaffleUnitsDemo.tsx" code={WaffleUnitsSrc}>
        <WaffleUnitsDemo />
      </Demo>

      <H2>Half arc (parliament chart)</H2>
      <p>
        <code>layout: &apos;arc&apos;</code> lays the cells in concentric rows of a half circle. With <code>unit: 1</code> there is one cell per seat
        (exactly as many cells as the values need). Each row gets cells in proportion to its length, and by default the cells fill in slices across all
        rows, so every group holds one wedge. <code>arcAngle</code> widens it up to a full ring, <code>innerRadius</code> sizes the hole,{' '}
        <code>arcRows</code> fixes the row count, and <code>centerLabel</code> / <code>centerCaption</code> write in the middle. Switch elections and the
        seats move between groups.
      </p>
      <Demo title="WaffleArcDemo.tsx" code={WaffleArcSrc}>
        <WaffleArcDemo />
      </Demo>
      <CodeBlock
        code={`<WaffleChart
  series={[{
    data: [{ label: 'Harbor', value: 95 }, { label: 'Meadow', value: 150 }, ...],
    layout: 'arc',
    unit: 1,                 // one cell per seat
    arcAngle: 180,           // 30 to 360 (a ring)
    innerRadius: 0.4,        // hole, as a share of the radius
    arcFill: 'wedge',        // 'wedge' (slices) | 'rows' (row by row)
    centerLabel: '450', centerCaption: 'seats',
  }]}
/>`}
      />

      <H2>Circle, clusters and horizontal bars</H2>
      <p>
        <code>layout: &apos;circle&apos;</code> is a round waffle: the cells nearest the center, filled clockwise like a pie (<code>arcFill: &apos;wedge&apos;</code>)
        or from the bottom up like a glass (<code>arcFill: &apos;rows&apos;</code>, good for a single level against a total).{' '}
        <code>layout: &apos;clusters&apos;</code> packs each category into its own compact block, so the blocks compare by size, with no empty cells. And{' '}
        <code>orientation: &apos;horizontal&apos;</code> turns the unit columns into rows with the labels in front, for long category names.
      </p>
      <Demo title="WaffleShapesDemo.tsx" code={WaffleShapesSrc}>
        <WaffleShapesDemo />
      </Demo>

      <H2>Entrances and updates</H2>
      <p>
        Eight entrances: cascade, random, radial, diagonal, spiral, rain, category and fade. Each sets the order cells start in, and the series&apos;{' '}
        <code>animation</code> sets the timing (<code>stagger</code> defaults to 0.6 for waffles). When the data changes (press New data, or pick an
        update mode, which loads new data to show it), cells either flow to their new places (each category keeps its cells) or stay put and recolor,
        sweeping through the cells in fill order.
      </p>
      <Demo title="WaffleEntrancesDemo.tsx" code={WaffleEntrancesSrc}>
        <WaffleEntrancesDemo />
      </Demo>

      <H2>Layout morphing and loading</H2>
      <p>
        Every layout uses the same cells, so switching layouts animates every cell to its new place (try the layout buttons in the first demo, or the
        layout demo in <a href={withBase('/features/morph')}>Chart-type morphing</a>). The skeleton loader draws a ghost waffle (a ghost arc for the
        arc layout) whose cells fill in when the data arrives: <a href={withBase('/features/loading')}>Loading → chart</a>.
      </p>

      <H2>Accessibility</H2>
      <ul>
        <li>
          Each category is one keyboard stop: ← / → move between categories, all of a category&apos;s cells light up and its tooltip opens.
        </li>
        <li>
          The announcement gives the value, the share and the cells: <i>“Search: 38, 38% of 100, 38 cells of 100”</i> (values that are already
          percentages skip the share).
        </li>
        <li>
          The generated description names the grid (or the arc and its rows: <i>“a half-circle arc of 450 cells in 11 rows”</i>), what one cell is worth, every category, the largest and smallest share, and how many cells are empty.
        </li>
        <li>The data table lists every category; reduced motion skips the entrances; light and dark themes keep empty cells distinct.</li>
      </ul>
      <Callout>
        Colors alone separate the categories, so keep to a few of them, use the legend (it shows each share), or switch to a labelled layout:{' '}
        <code>&apos;multiples&apos;</code>, <code>&apos;bars&apos;</code> or <code>&apos;clusters&apos;</code>.
      </Callout>

      <H2>API</H2>
      <PropsTable
        rows={[
          { name: 'data', type: '{ label, value }[] | number[]', description: 'Categories (`dimension` / `metric` rename the fields; `colorField` or `color` per row).' },
          { name: 'rows / columns', type: 'number', default: '10 / 10', description: 'Grid size. 10 × 10 makes each cell 1% of the total.' },
          { name: 'total', type: 'number', default: 'sum of values', description: 'Value of the whole grid, e.g. a goal; cells past the values stay empty.' },
          {
            name: 'unit',
            type: 'number',
            description:
              'Value of one cell (unit chart), taking precedence over `total`. The grid grows to fit, keeping `columns` (or `rows` when filling down columns); the arc, circle and clusters get exactly the cells they need. Shares are of the sum of the values. At most 20,000 cells.',
          },
          {
            name: 'layout',
            type: "'grid' | 'multiples' | 'bars' | 'arc' | 'circle' | 'clusters'",
            default: "'grid'",
            description: 'One shared waffle, one per category, a bar of cells per category, a half arc (parliament chart), a round waffle, or a compact block per category.',
          },
          { name: 'orientation', type: "'vertical' | 'horizontal'", default: "'vertical'", description: 'Bars layout: columns, or rows with the labels in front.' },
          { name: 'arcAngle / innerRadius / arcRows', type: 'degrees / 0–0.95 / number', default: '180 / 0.4 / auto', description: 'Arc shape: sweep (360 is a ring), hole, and rows (auto makes the cells largest).' },
          {
            name: 'arcFill',
            type: "'wedge' | 'rows'",
            default: "'wedge'",
            description: 'Arc and circle fill order: slices, or row by row (the arc from the inside, the circle from the bottom up). An `origin` ending in right starts on the right.',
          },
          { name: 'centerLabel / centerCaption', type: 'string', description: 'Large and small text in the middle of the arc.' },
          {
            name: 'fillDirection / origin / snake',
            type: "'row' | 'column' / corner / boolean",
            default: "'row' / 'top-left' / false",
            description: 'Fill order of the grid and multiples. Snake runs every other row backwards. On the arc and circle, an origin ending in right starts on the right.',
          },
          { name: 'sort', type: "'none' | 'desc' | 'asc'", default: "'none'", description: 'Category order (the legend follows it).' },
          { name: 'cellShape / cellRadius / gap', type: "'square' | 'rounded' | 'circle' / px / px", default: "'rounded' ('circle' on the arc) / auto / auto", description: 'Cell look.' },
          { name: 'aspect', type: "'square' | 'fill'", default: "'square'", description: 'Square cells centered in the plot, or cells stretched to fill it (grid, multiples and bars).' },
          { name: 'partialCells', type: 'boolean', default: 'false', description: 'Fractions fill part of a cell instead of being rounded (grid, multiples, bars and clusters; the arc and circle round).' },
          { name: 'rounding', type: "'largest-remainder' | 'round' | 'floor' | 'ceil'", default: "'largest-remainder'", description: 'Whole-cell rounding.' },
          { name: 'showEmpty / emptyColor', type: 'boolean / color', default: 'true / neutral', description: 'Cells not taken by any category (grid, multiples, arc and circle).' },
          { name: 'showLabels / valueLabel', type: "boolean / 'percent' | 'value' | 'both' | 'cells' | false", default: "true / 'percent'", description: 'Labels on multiples, bars and clusters.' },
          { name: 'legendValue', type: "'percent' | 'value' | false", default: "'percent'", description: 'Value added to each legend entry (formatted like the tooltips).' },
          { name: 'barWidth', type: 'number', default: '2', description: 'Thickness in cells of each bar in the bars layout.' },
          { name: 'enterAnimation', type: "'cascade' | 'random' | 'radial' | 'diagonal' | 'rain' | 'spiral' | 'category' | 'fade' | 'none'", default: "'cascade'", description: 'Entrance order and motion.' },
          {
            name: 'updateAnimation',
            type: "'flow' | 'recolor'",
            default: "'flow'",
            description: 'Data changes move each category’s cells to their new places, or recolor the cells in place; either way they sweep in fill order.',
          },
          { name: 'animation', type: 'boolean | { duration, easing, stagger }', description: "Series timing over the chart's (stagger defaults to 0.6)." },
          {
            name: 'waffleAllocation(options, points) / waffleCounts(values, unit, rounding?, cap?) / waffleArcRows(cells, options)',
            type: 'function',
            description: 'Exported from @rsc-gl/core: the grid size, cells per category and arc rows, for custom legends and labels.',
          },
        ]}
      />
    </Page>
  );
}
