import { BarChart } from '@rsc-gl/react';
import A11yGallery from '../demos/a11y/A11yGallery';
import A11yGallerySrc from '../demos/a11y/A11yGallery.tsx?raw';
import A11yGallery3D from '../demos/a11y/A11yGallery3D';
import A11yGallery3DSrc from '../demos/a11y/A11yGallery3D.tsx?raw';
import DataTableSound from '../demos/a11y/DataTableSound';
import DataTableSoundSrc from '../demos/a11y/DataTableSound.tsx?raw';
import { Callout, Demo, H2, H3, Page, PropsTable, useSite } from '../components/docs';
import { CodeBlock } from '../components/highlight';

const KEYS: [string, string][] = [
  ['← / →', 'Previous / next item in the series'],
  ['↑ / ↓', 'Previous / next series'],
  ['Home / End', 'First / last item (Ctrl: first / last series)'],
  ['Page Up / Page Down', 'Jump a tenth of the items'],
  ['Enter / Space', 'Activate (onItemClick, popovers)'],
  ['Esc', 'Leave item navigation, close the table or help'],
  ['T', 'Show / hide the data table'],
  ['?', 'List the keyboard shortcuts (shown and announced)'],
  ['S', 'Play the focused series as tones (with sonification)'],
  ['Shift + arrows, + / −', '3D only: rotate the camera, zoom'],
];

type Level = 'full' | 'partial';
const COVERAGE: { type: string; keyboard: Level; announce: Level; table: Level; description: Level; note?: string }[] = [
  { type: 'Bar, stacked bar', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  {
    type: 'Line, area, range area',
    keyboard: 'full',
    announce: 'full',
    table: 'full',
    description: 'full',
    note: 'Very long lines are drawn decimated; points without a drawn vertex are skipped by the arrows (up to 20,000 points) or announced without a focus ring.',
  },
  {
    type: 'Scatter, bubble',
    keyboard: 'full',
    announce: 'full',
    table: 'full',
    description: 'full',
    note: 'Typed-array series (millions of points) build the table on demand (T) and show the first 500 rows.',
  },
  { type: 'Pie, donut', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Radar', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Sunburst', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Chord', keyboard: 'full', announce: 'full', table: 'full', description: 'full', note: 'Both directions of a two-way ribbon are separate stops.' },
  { type: 'Radial bars', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Funnel, pyramid', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  {
    type: 'Waffle',
    keyboard: 'full',
    announce: 'full',
    table: 'full',
    description: 'full',
    note: 'Each category is one stop (not each cell); its cells light up together. The sentence gives the value, the share and the cells; the summary names the grid and what one cell is worth.',
  },
  { type: 'Treemap', keyboard: 'full', announce: 'full', table: 'full', description: 'full', note: 'Groups are stops too (focus on their header).' },
  { type: 'Sankey', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Venn', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Bullet', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  {
    type: 'Heatmap',
    keyboard: 'full',
    announce: 'full',
    table: 'full',
    description: 'full',
    note: '← / → walk the cells in data order; ↑ / ↓ move to the cell above or below.',
  },
  { type: 'Candlestick, OHLC', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Range bars, Gantt', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Waterfall', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Boxplot', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Histogram', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Map (choropleth)', keyboard: 'full', announce: 'full', table: 'full', description: 'full', note: 'Regions without a shape are skipped.' },
  { type: 'Radial line', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  { type: 'Morph', keyboard: 'full', announce: 'full', table: 'full', description: 'full' },
  {
    type: '3D bars, scatter, pie, funnel, ribbon, stacked bars',
    keyboard: 'full',
    announce: 'partial',
    table: 'full',
    description: 'full',
    note: 'Announcements are built from the tooltip rows (label and values), not a type-specific sentence.',
  },
  {
    type: '3D surface',
    keyboard: 'partial',
    announce: 'partial',
    table: 'partial',
    description: 'full',
    note: 'Navigates and tabulates a sampled grid of about 40 × 40 vertices.',
  },
  {
    type: '3D globe, network, vector field, histogram, treemap, map, trajectory',
    keyboard: 'full',
    announce: 'partial',
    table: 'full',
    description: 'partial',
    note: 'The description gives the item count, not a type-specific summary.',
  },
];

const mark = (l: Level) => (l === 'full' ? '✓' : 'Partial');

export function AccessibilityPage() {
  const { scheme } = useSite();
  return (
    <Page
      title="Accessibility"
      lede="Charts with a semantic HTML layer, on every renderer: keyboard navigation for every chart type, sentences written for each type, generated summaries, a data table, and the same for 3D."
    >
      <H2>Keyboard navigation</H2>
      <p>Click the chart (or Tab to it) and use the keys below. The focused item is highlighted, its tooltip opens, and a live region announces it.</p>
      <Demo>
        <BarChart
          height={260}
          colorScheme={scheme}
          title="Quarterly revenue"
          xAxis={[{ data: ['Q1', 'Q2', 'Q3', 'Q4'] }]}
          series={[
            { data: [42, 58, 61, 77], label: '2025' },
            { data: [51, 63, 70, 88], label: '2026' },
          ]}
        />
      </Demo>
      <table className="props">
        <thead>
          <tr>
            <th>Key</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {KEYS.map(([k, a]) => (
            <tr key={k}>
              <td>
                <code>{k}</code>
              </td>
              <td>{a}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <H2>Semantics</H2>
      <ul>
        <li>
          The root has <code>role="graphics-document"</code>, an <code>aria-label</code> generated from the title, chart type and series names (override it with{' '}
          <code>description</code>), and <code>aria-keyshortcuts</code> listing the keys above.
        </li>
        <li>
          <code>aria-describedby</code> points at a generated summary written for the chart type: lowest, highest and trend for lines and bars, total and
          largest share for pies, conversion for funnels, biggest flow for sankeys, five-number summaries for boxplots, and so on. Small data tables are part of
          the description too.
        </li>
        <li>
          Every chart has a data table built from <code>getDataRows()</code>. It is visually hidden but in the accessibility tree, so screen readers can browse
          it; <code>T</code> or the optional <code>dataTableButton</code> shows it on screen.
        </li>
        <li>
          Legend entries are buttons with <code>aria-pressed</code>; tooltips use <code>role="tooltip"</code>; gauges use <code>role="meter"</code>.
        </li>
        <li>
          The GPU and overlay canvases are <code>aria-hidden</code>. All information is available through the semantic layer.
        </li>
        <li>Reduced-motion preferences disable transitions (and the 3D camera does not turn towards focused items).</li>
        <li>
          A marquee with <code>compare</code> announces the change when the drag ends (“Jan 5 to Feb 3. Revenue up $7.7k (+6.4%), from $120.1k to
          $127.8k.”), so the comparison is not only visual.
        </li>
      </ul>

      <H2>Every chart, accessible</H2>
      <p>
        One card per chart type. Press <b>Try with keyboard</b> (or Tab to a chart) and use the arrow keys: the transcript under the chart shows exactly what
        the chart's live region announces, the sentence a screen reader would speak. Each type writes its own sentence: a pie slice says its share of the total,
        a sankey link says where it flows, a candle reads open, high, low and close.
      </p>
      <Demo title="A11yGallery.tsx" code={A11yGallerySrc}>
        <A11yGallery />
      </Demo>
      <H3>3D charts</H3>
      <p>
        3D charts have the same layer. The arrow keys move between items (bars, points, slices, stages, tiles) and the camera turns so the focused item faces
        you; Shift + arrows rotate the camera by hand.
      </p>
      <Demo title="A11yGallery3D.tsx" code={A11yGallery3DSrc}>
        <A11yGallery3D />
      </Demo>

      <H2>Data table, sound and wording</H2>
      <p>
        <code>dataTableButton</code> adds a visible toggle for the table. <code>sonification</code> lets <code>S</code> play the focused series as tones: higher
        values sound higher, and the sound pans from left to right. <code>describeItem</code> rewrites the announced sentence, for localization or domain
        wording.
      </p>
      <Demo title="DataTableSound.tsx" code={DataTableSoundSrc}>
        <DataTableSound />
      </Demo>
      <PropsTable
        rows={[
          { name: 'description', type: 'string', description: 'Accessible name. Generated from the title, type and series when omitted.' },
          { name: 'dataTableButton', type: 'boolean', default: 'false', description: 'Shows a "Data table" button over the plot. The T key works either way.' },
          { name: 'sonification', type: 'boolean', default: 'false', description: 'Lets S play the focused series as tones (Web Audio). Opt-in.' },
          {
            name: 'describeItem',
            type: '(item, text) => string',
            description: 'Rewrites the sentence announced for a focused item; text is the built-in sentence.',
          },
          { name: 'disableKeyboardNavigation', type: 'boolean', default: 'false', description: 'Removes the chart from the tab order and turns off the keys.' },
        ]}
      />
      <p>
        The same features are methods on the chart instance: <code>chart.describe()</code> returns the generated description,{' '}
        <code>chart.toggleDataTable()</code> shows or hides the table, and <code>chart.announce(text)</code> speaks through the chart's live region.
      </p>

      <H3>Custom series types</H3>
      <p>
        A series definition can supply its own sentence and summary. Without them, the chart announces <i>series, category, value</i> and describes the chart by
        type and series names.
      </p>
      <CodeBlock
        code={`const mySeries: SeriesDefinition<MyOptions> = {
  type: 'my-series',
  // ...normalize, createRenderer...
  describeItem: (series, point, formatter, ctx) =>
    \`\${point.label}: \${formatter.number(point.y ?? 0)} of \${series.options.capacity}\`,
  summarize: (series, formatter) => \`\${series.length} gauges, \${countFull(series)} at capacity.\`,
};`}
      />

      <H2>Coverage</H2>
      <p>
        What each chart type supports. <i>Partial</i> means it works with the limits in the note. Every type also has the focus ring at its item, reduced
        motion, and themed contrast in light and dark.
      </p>
      <table className="props">
        <thead>
          <tr>
            <th>Chart type</th>
            <th>Keyboard</th>
            <th>Announcements</th>
            <th>Data table</th>
            <th>Description</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {COVERAGE.map((c) => (
            <tr key={c.type}>
              <td>{c.type}</td>
              <td>{mark(c.keyboard)}</td>
              <td>{mark(c.announce)}</td>
              <td>{mark(c.table)}</td>
              <td>{mark(c.description)}</td>
              <td style={{ minWidth: 200 }}>{c.note ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <H2>Testing with screen readers</H2>
      <Callout>
        A chart is a document region, so screen readers start in their reading mode, where the arrow keys move the reading cursor. Switch to focus (forms) mode
        on the chart to send it the arrow keys, or read the hidden data table in reading mode.
      </Callout>
      <H3>NVDA (Windows)</H3>
      <ol>
        <li>Open the page in Firefox or Chrome. Press Tab until NVDA reads the chart's name and description.</li>
        <li>
          Press <kbd>NVDA</kbd> + <kbd>Space</kbd> to switch to focus mode (you hear a high beep), then use the arrow keys. Each item is read from the live
          region.
        </li>
        <li>
          Press <kbd>T</kbd> to show the table, <kbd>?</kbd> to hear the shortcuts. Back in browse mode (<kbd>NVDA</kbd> + <kbd>Space</kbd>), press <kbd>T</kbd>{' '}
          (next table) to reach the data table and read it with <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + arrows.
        </li>
      </ol>
      <H3>JAWS (Windows)</H3>
      <ol>
        <li>Tab to the chart. JAWS reads the name and the description.</li>
        <li>
          Press <kbd>Enter</kbd> to turn on forms mode (or <kbd>Insert</kbd> + <kbd>3</kbd> to pass the next key through), then use the arrow keys.
        </li>
        <li>
          Press <kbd>Numpad Plus</kbd> to leave forms mode, then <kbd>T</kbd> to jump to the data table and <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + arrows to move
          between cells.
        </li>
      </ol>
      <H3>VoiceOver (macOS)</H3>
      <ol>
        <li>
          Turn VoiceOver on (<kbd>Cmd</kbd> + <kbd>F5</kbd>) and use Safari. Tab to the chart: VoiceOver reads its name and description.
        </li>
        <li>
          If arrows move the VoiceOver cursor, turn Quick Nav off (<kbd>Left</kbd> + <kbd>Right</kbd> arrows together). The arrow keys then reach the chart and
          announcements are spoken.
        </li>
        <li>
          Use the rotor (<kbd>VO</kbd> + <kbd>U</kbd>) and pick Tables to reach the data table.
        </li>
      </ol>
      <H3>TalkBack (Android)</H3>
      <ol>
        <li>Swipe right until TalkBack reads the chart's name, then keep swiping: the description and the hidden data table are read cell by cell.</li>
        <li>
          Touch screens have no arrow keys: turn on <code>dataTableButton</code> so touch users can open the table on screen, or attach a keyboard.
        </li>
        <li>With a keyboard attached, the arrows, T and ? work as on desktop.</li>
      </ol>
    </Page>
  );
}
