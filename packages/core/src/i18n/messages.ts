/**
 * Every user-visible string the charts build in: control labels, loading / empty / error states, the data table,
 * keyboard help, screen-reader summaries and announcements, plugin chrome (toolbar, zoom, marquee, drilldown)
 * and the D3 "unsupported" notice. Pass a partial `messages` object as a chart option to replace any of them;
 * strings with parameters (counts, values, names) are functions. Numbers inside messages arrive already
 * formatted for the chart's `locale`.
 */
export interface ChartMessages {
  /* ---------------------------------------------------------------- states */
  /** Shown while `loading` is true (the `loadingText` option wins). */
  loading: string;
  /** Shown when there is no data (the `noDataText` option wins). */
  noData: string;
  /** Shown when no renderer could be created. */
  rendererUnavailable: (error: string) => string;
  /** `aria-roledescription` of the chart. */
  roleDescription: string;

  /* ---------------------------------------------------------------- data table */
  /** The button that shows the data table. */
  showTable: string;
  /** The same button while the table is shown. */
  hideTable: string;
  /** Accessible name of the data table, from the chart's label. */
  tableLabel: (chartLabel: string) => string;
  /** Caption of the data table (`title` is the chart title, when it has one). */
  tableCaption: (title: string | undefined) => string;
  /** Added to the caption when only the first rows are shown. */
  tableTruncated: (shown: string, total: string) => string;
  /** Header of the column with tooltip text. */
  tableDetails: string;
  /** Text of the hidden table of a very large data set. */
  tableTooLarge: string;
  /** Announced when the table is shown or hidden. */
  tableShown: string;
  tableHidden: string;

  /* ---------------------------------------------------------------- description */
  /** Readable name of a series type in the description ('line', 'range bar'). */
  typeName: (type: string) => string;
  /**
   * The generated accessible name: "Sales. Line and bar chart with 2 series: North, South." `types` are already
   * readable names; `named` the series with a name of their own (at most 8); `count` the visible series.
   */
  chartLabel: (p: { title?: string; types: string[]; count: number; named: string[]; more: boolean }) => string;
  /** Appended to the description when keyboard navigation is on. */
  keyboardHint: string;

  /* ---------------------------------------------------------------- keyboard */
  /** Title of the shortcut panel (`?`). */
  shortcutsTitle: string;
  /** Rows of the shortcut panel: [keys, action]. `sonification` adds the S key. */
  shortcuts: (p: { sonification: boolean }) => [string, string][];
  /** Spoken form of the shortcut list when the panel opens. */
  shortcutsAnnouncement: (rows: [string, string][]) => string;
  /** Announced when Escape leaves item navigation. */
  leftNavigation: string;
  /** Announced for a focused item: its description, its position, and the series position when it changed. */
  itemAnnouncement: (p: { item: string; position: string; count: string; series?: string; seriesCount?: string }) => string;
  /** Fallback item sentence: "{series}, {category}, {label}, {value}". */
  itemText: (p: { series: string; category?: string; label?: string; value: string }) => string;

  /* ---------------------------------------------------------------- sonification */
  soundStopped: string;
  soundUnavailable: string;
  nothingToPlay: string;
  playing: (p: { series: string; count: string; low: string; high: string }) => string;

  /* ---------------------------------------------------------------- tooltips */
  /** Series label of an axis annotation without a label. */
  annotation: string;

  /* ---------------------------------------------------------------- toolbar, zoom, marquee */
  /** Accessible name of the toolbar. */
  toolbar: string;
  zoomIn: string;
  zoomOut: string;
  resetZoom: string;
  downloadPng: string;
  downloadSvg: string;
  downloadPdf: string;
  downloadCsv: string;
  downloadXlsx: string;
  copyImage: string;
  print: string;
  fullscreen: string;
  /** Accessible name of the zoom range buttons. */
  zoomRanges: string;
  /** The hint shown when a plain wheel scrolls past an unfocused zoomable chart (`key` is 'Ctrl' or '⌘'). */
  wheelHint: (key: string) => string;
  /** The compare badge: no change between the ends. */
  noChange: string;
  /** The compare badge: rows that did not fit. */
  moreSeries: (count: string) => string;
  /** The compare badge's statistics row. */
  selectionStats: (p: { low: string; high: string; mean: string; count: string }) => string;
  /** One series in the spoken comparison ("Sales up 7 (+6%), from 112 to 120."). `direction` is 'up', 'down' or 'flat'. */
  comparisonSeries: (p: { series: string; direction: 'up' | 'down' | 'flat'; change: string; percent: string; from: string; to: string; fromX?: string; toX?: string }) => string;
  /** The spoken comparison: the x range, then every series. */
  comparison: (p: { from: string; to: string; series: string[] }) => string;

  /* ---------------------------------------------------------------- drilldown */
  /** First breadcrumb when the root node has no name of its own. */
  drillRoot: string;
  /** Accessible name of the breadcrumb navigation. */
  drillPath: string;
  /** Accessible name of the first crumb. */
  drillTopLevel: (label: string) => string;
  /** Announced after a drill: the path below the root (empty at the top). */
  drillShowing: (path: string[]) => string;

  /* ---------------------------------------------------------------- renderer notice */
  /** Title of the notice shown where the D3 renderers cannot draw a chart. */
  unsupported: string;

  /* ---------------------------------------------------------------- summary fragments (series summaries, item sentences) */
  noValue: string;
  /** "3 values" (`count` formatted, `n` the number). */
  values: (count: string, n: number) => string;
  lowest: (value: string) => string;
  highest: (value: string) => string;
  trendingUp: string;
  trendingDown: string;
  roughlyFlat: string;
  unchanged: string;
  /** "up 12 (8%)". */
  change: (direction: 'up' | 'down', amount: string, percent?: string) => string;
  /** "from Jan to Dec". */
  fromTo: (from: string, to: string) => string;
  /** "Visits: no values." */
  seriesNoValues: (series: string) => string;
  /** "2 more series." */
  moreSeriesSummary: (count: number) => string;
  /** Part-of-whole summary ("Total 8,900 across 5 slices. Largest: Chrome, 58% (5,200). Smallest: …"). */
  shareSummary: (p: { total: string; count: string; n: number; noun: string; largest: string; largestShare: string; largestValue: string; smallest?: string; smallestShare?: string }) => string;
  /** Part-of-whole series with nothing to show ("No slices."). */
  shareNone: (noun: string) => string;
  /** "strong positive correlation (r = 0.84)". */
  correlation: (p: { strength: 'strong' | 'moderate' | 'weak' | 'none'; sign: 'positive' | 'negative' | ''; r: string }) => string;
  /** Hierarchy item ("Tech / Cloud: 42, 12% of total, 35% of Tech, group of 3 items"). */
  hierarchyItem: (p: { path: string; value: string; share: string; parent?: string; parentShare?: string; children: number }) => string;
  /** Hierarchy summary. */
  hierarchySummary: (p: { total: string; groups: number; items: number; largest: string; largestShare: string }) => string;
  hierarchyEmpty: string;
  /** "1 item", "3 items" for any noun ('slice', 'value', 'group', ...); `many` is an irregular plural ('axes'). */
  plural: (count: string, n: number, word: string, many?: string) => string;

  /* ---------------------------------------------------------------- series sentences (per chart type) */
  /*
   * Item sentences (`describeItem`) and summaries (`summarize`) of the built-in series types. Every value arrives
   * formatted; counts with a noun ("3 stages") are built with `plural` above, so translating `plural` covers them.
   */
  /** "A", "A and B", "A, B and C". */
  list: (items: string[]) => string;
  /** A list cut short: "A, B and C and more". */
  andMore: (list: string) => string;
  /** "3 of 4", "42% of Visits": a part of a whole. */
  of: (part: string, whole: string) => string;
  /** "10 to 20": a span between two formatted values. */
  range: (from: string, to: string) => string;
  /** "up to 20" (cumulative histogram bins). */
  upTo: (value: string) => string;
  /** A series with nothing of a kind: "Prices: no ranges." (`noun` is the English plural: 'prices', 'ranges', ...). */
  seriesNone: (series: string, noun: string) => string;
  /** An item without values: "B: no values". */
  itemNoValues: (name: string) => string;
  /** "stacked from 10 to 30" (stacked bars). */
  stackedRange: (from: string, to: string) => string;
  /** "up 3 (20%) from Q1": change since the previous category. */
  changeFrom: (change: string, from: string) => string;
  /** "up 3 (20%) from previous" (lines and areas). */
  changeFromPrevious: (change: string) => string;
  /** "error ± 1.5", "x error ± 1.5". */
  errorPlusMinus: (amount: string, axis?: string) => string;
  /** "interval 10 to 15", "y interval 10 to 15". */
  errorInterval: (low: string, high: string, axis?: string) => string;
  /** "size 12" (bubbles). */
  pointSize: (size: string) => string;
  /** "From A to B, 120": a flow of a sankey or chord diagram. */
  flowItem: (from: string, to: string, value: string) => string;
  /** "Largest flow: From A to B, 120." */
  largestFlow: (flow: string) => string;
  /** "Lollipop chart. …": the chart kind before the series summaries. */
  kindSummary: (kind: 'lollipop' | 'violin' | 'ridgeline', summary: string) => string;

  /** Calendar: "Calendar of Steps for 2024: 300 days with values, total 9,000. Highest day: …, 80. Highest month: May 2024." */
  calendarSummary: (p: { series: string; span: string; days: string; total: string; topDay: string; topValue: string; topMonth: string }) => string;
  /** Calendar without values: "Calendar 2024: no days with values." */
  calendarEmpty: (span: string) => string;
  /** Heatmap cell in the summary: "12 at Mon, 9 AM". */
  heatmapCell: (value: string, row: string, column: string) => string;
  /** Heatmap: "7 rows by 24 columns. Lowest 1 at Sun, 3 AM; highest 98 at Mon, 9 AM." */
  heatmapSummary: (p: { rows: string; columns: string; lowest: string; highest: string }) => string;
  /** Candlestick direction: "up", "down", "unchanged". */
  candleDirection: (direction: 'up' | 'down' | 'unchanged') => string;
  /** Candlestick: "Mar 3: open 10, high 12, low 9, close 11, up, volume 1.2M" (`direction` from `candleDirection`). */
  candleItem: (p: { x: string; open: string; high: string; low: string; close: string; direction?: string; volume?: string }) => string;
  /** Candlestick summary: periods, first open, last close, change, high and low with dates, closes up. */
  candleSummary: (p: { periods: string; from: string; to: string; open: string; close: string; change: string; high: string; highAt: string; low: string; lowAt: string; ups: string; count: string }) => string;
  /** Range bar: "Design (Team A): Mar 1 to Mar 9, 40% complete". */
  rangeItem: (p: { name: string; span: string; progress?: string }) => string;
  /** Range bar summary: "Tasks: 4 ranges from Mar 1 to Apr 2." */
  rangeSummary: (p: { series: string; ranges: string; from: string; to: string }) => string;
  /** Waterfall total: "End: total 120". */
  waterfallTotal: (x: string, value: string) => string;
  /** Waterfall step: "Q2: plus 30, running total 130". */
  waterfallStep: (p: { x: string; sign: 'plus' | 'minus' | ''; value: string; running: string }) => string;
  /** Waterfall summary: "5 steps: 3 increases and 2 decreases, ending at 120. Largest change: Q2, 30." */
  waterfallSummary: (p: { steps: string; increases: number; decreases: number; end: string; largest?: string; largestValue?: string }) => string;
  /** Box plot: "A: min 2, Q1 10, median 14, Q3 18, max 25, 2 outliers". */
  boxItem: (p: { x: string; min: string; q1: string; median: string; q3: string; max: string; outliers?: string }) => string;
  /** Box plot summary: "3 groups: A, B and C. Highest median 14 (A), lowest median 9 (C)." */
  boxSummary: (p: { groups: string; names: string; highest: string; highestAt: string; lowest: string; lowestAt: string }) => string;
  /** Contour band: "Level 2: density 0.1 to 0.2, 12% of the area". */
  contourItem: (p: { level: string; series: string; band: string; share: string }) => string;
  /** Contour summary, with where the highest level sits (`areas` when it is split). */
  contourSummary: (p: { series: string; levels: string; from: string; to: string; peak?: { x: string; y: string; areas?: string } }) => string;
  /** Hexbin cell: "Hexagon around x 1.2, y 3.4: 12 points". */
  hexItem: (p: { x: string; y: string; value: string }) => string;
  /** Hexbin summary: "Hexagonal bins: 1,000 points in 85 hexagons; the highest is around x 1, y 2 with 40 points." */
  hexSummary: (p: { points: string; hexagons: string; x: string; y: string; value: string }) => string;
  /** Histogram bin: "Ages, 20 to 30: 12 values, 8.0%" (`values` from `values`). */
  histogramItem: (p: { series: string; range: string; values: string; share: string }) => string;
  /** Histogram summary: "Ages: 150 values in 10 bins from 0 to 100; the largest bin is 20 to 30 with 40." */
  histogramSummary: (p: { series: string; values: string; bins: string; from: string; to: string; largest: string; largestCount: string }) => string;
  /** 2D histogram cell: "x 0 to 10, y 5 to 10: 12". */
  histogram2dItem: (p: { x: string; y: string; value: string }) => string;
  /** 2D histogram summary: "1,000 pairs of values in 40 cells; the busiest cell is x 0 to 10, y 5 to 10 with 80." */
  histogram2dSummary: (p: { pairs: string; cells: string; x: string; y: string; count: string }) => string;
  /** Map region: "Ohio: 12, rank 3 of 50" (no `value`: "Ohio: no data"). */
  mapItem: (p: { name: string; value?: string; rank: string; count: string }) => string;
  /** Map summary: "Sales: 50 regions with data. Highest Ohio (90), lowest Utah (2)." */
  mapSummary: (p: { series: string; regions: string; highest: string; highestValue: string; lowest: string; lowestValue: string }) => string;
  /** Map without values: "Sales: no regions with data." */
  mapEmpty: (series: string) => string;
  /** Marimekko segment: "Phones in North: 40, 25% of North and 10% of the total". */
  mekkoItem: (p: { series: string; column: string; value: string; ofColumn: string; ofTotal: string }) => string;
  /** Marimekko summary: columns, segments, total, widest column and largest segment. */
  mekkoSummary: (p: { columns: string; names: string; segments: string; total: string; widest: string; widestShare: string; largest?: string; largestShare?: string }) => string;
  /** Marimekko without values. */
  mekkoEmpty: string;
  /** Parallel coordinates row without a label: "Row 3". */
  rowName: (n: string) => string;
  /** Parallel coordinates summary (`groups` only with several groups; `relation` names the most related neighbor axes). */
  parallelSummary: (p: { rows: string; groups?: { count: string; names: string }; axes: string; axisNames: string; relation?: { a: string; b: string; correlation: string } }) => string;
  /** Radar summary: "Team A: strongest Speed (9), weakest Cost (2)." */
  radarSummary: (p: { series: string; strongest: string; strongestValue: string; weakest: string; weakestValue: string }) => string;
  /** Chord group: "A: 30 out to 2 groups, 20 in from 3 groups". */
  chordGroup: (p: { name: string; out: string; outGroups: string; into: string; inGroups: string }) => string;
  /** Chord summary: "4 groups (A, B, C and D) with 12 flows." (`largest` from `largestFlow`). */
  chordSummary: (p: { groups: string; names: string; flows: string; largest?: string }) => string;
  /** Dumbbell pair or slope row: "A: 2020 10, 2024 14, up 4 (40%)". */
  dumbbellItem: (p: { x: string; start: string; startValue: string; end: string; endValue: string; change?: string }) => string;
  /** Default names of the dumbbell ends when the options name none. */
  dumbbellStart: string;
  dumbbellEnd: string;
  /** Dumbbell summary. */
  dumbbellSummary: (p: { start: string; end: string; categories: string; increased: number; notIncreased: number; largest: string; change: string }) => string;
  /** Default names of the slope chart ends when the options name none. */
  slopeStart: string;
  slopeEnd: string;
  /** Slope summary (`risers` lists up to four rows that rose). */
  slopeSummary: (p: { start: string; end: string; rows: string; rose: number; risers?: string; fell: number; largest: string; change: string }) => string;
  /** Scatter summary: "Pairs: 3 points, x from 1 to 3, y from 2 to 6, strong positive correlation (r = 1.00)." */
  scatterSummary: (p: { series: string; points: string; xFrom: string; xTo: string; yFrom: string; yTo: string; correlation: string }) => string;
  /** Distribution of a sample: "60 values, median 4, middle half from 3 to 5, range 1 to 9, skewed toward high values". */
  distribution: (p: { values: string; median: string; q1: string; q3: string; min: string; max: string; skew?: 'high' | 'low' }) => string;
  /** Violin / ridgeline summary per series. */
  distributionSummary: (p: { count: string; series: string; names: string; highest: string; highestAt: string; lowest: string; lowestAt: string; widest: string }) => string;
  /** Waffle cell value: "1 cell = 5". */
  cellUnit: (unit: string) => string;
  /** The waffle layout in its summary ("a 10 by 10 grid of 100 cells", "a ring of 100 cells in 4 rows"). */
  waffleLayout: (p: { layout: 'grid' | 'multiples' | 'rows' | 'columns' | 'arc' | 'circle' | 'clusters'; cells: string; rows?: string; columns?: string; grids?: string; arcRows?: string; degrees?: number }) => string;
  /** Waffle summary: layout, unit, categories, total, largest and smallest category, empty cells. */
  waffleSummary: (p: { layout: string; unit: string; names: string; total: string; largest: string; largestShare: string; largestCells: string; smallest?: string; smallestShare?: string; empty?: string }) => string;
  /** Waffle without categories. */
  waffleEmpty: string;
  /** Funnel stage: "Cart, stage 2, 400, 40% of Visit, 40% of Visit". */
  funnelItem: (p: { name: string; stage?: string; value: string; ofFirst?: string; ofPrevious?: string }) => string;
  /** Funnel summary (`drop` is the step keeping the smallest share). */
  funnelSummary: (p: { stages: string; first: string; firstValue: string; last: string; lastValue: string; overall: string; drop?: { from: string; to: string; share: string } }) => string;
  /** Funnel without stages. */
  funnelEmpty: string;
  /** Sankey node: "B: 5 in from A; 3 out to C and D" (neither: "B: no flows"). */
  sankeyNode: (p: { name: string; into?: { value: string; from: string }; out?: { value: string; to: string } }) => string;
  /** Sankey summary: "3 nodes and 2 flows, from A to B and C. Largest flow: From A to B, 5." */
  sankeySummary: (p: { nodes: string; flows: string; sources: string; sinks: string; largest?: string }) => string;
  /** Venn overlap: "Both, A and B: 3" (`all` with three or more sets: "all of A, B and C"). */
  vennOverlap: (p: { label?: string; all: boolean; sets: string; value: string }) => string;
  /** Venn summary: "2 sets (A and B) and 1 overlap. Largest set: A, 10." */
  vennSummary: (p: { sets: string; names: string; overlaps: string; largest?: string; largestValue?: string }) => string;
  /** Bullet measure: "Revenue: 80, below target 100 by 20 (80% of target)". */
  bulletItem: (p: { name: string; value: string; target?: string; meets?: boolean; difference?: string; share?: string }) => string;
  /** Bullet summary: "3 measures; 2 of 3 meet their target (below: Cost)." */
  bulletSummary: (p: { measures: string; met: number; withTarget: number; below?: string }) => string;
  /** Force graph node: "Alice, Engineering, 12, 3 links: Bob, Carol and Dan" (no links: "Alice: no links"). */
  forceNode: (p: { name: string; group?: string; value?: string; links: string; count: number; neighbors: string }) => string;
  /** One of the most connected nodes in the force graph summary: "Alice (12 links)". */
  forceHub: (name: string, links: string) => string;
  /** Force graph summary: "120 nodes and 340 links in 5 groups. Most connected: Alice (12 links) and Bob (9 links)." */
  forceSummary: (p: { nodes: string; links: string; groups?: string; hubs: string }) => string;
}

const TYPE_NAMES: Record<string, string> = { rangeBar: 'range bar', radialBar: 'radial bar', radialLine: 'radial line', morph: 'morphing', histogram2d: '2D histogram', force: 'network' };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (count: string, n: number, word: string, many = `${word}s`) => `${count} ${n === 1 ? word : many}`;

/** The built-in (English) messages. */
export const DEFAULT_MESSAGES: ChartMessages = {
  loading: 'Loading…',
  noData: 'No data found',
  rendererUnavailable: (e) => `GPU rendering unavailable: ${e}`,
  roleDescription: 'visualization',

  showTable: 'Data table',
  hideTable: 'Hide table',
  tableLabel: (label) => {
    const base = label.replace(/\.$/, '');
    return `Data: ${base.length > 80 ? `${base.slice(0, 79)}…` : base}`;
  },
  tableCaption: (title) => (title ? `${title}: data` : 'Chart data'),
  tableTruncated: (shown, total) => ` (first ${shown} of ${total} rows)`,
  tableDetails: 'Details',
  tableTooLarge: 'Large data set: press T to build the data table.',
  tableShown: 'Data table shown. Press T again to hide it.',
  tableHidden: 'Data table hidden.',

  typeName: (type) => TYPE_NAMES[type] ?? type,
  chartLabel: ({ title, types, count, named, more }) => {
    const what = `${types.join(' and ')} chart${named.length ? ` with ${count} series: ${named.join(', ')}${more ? ' and more' : ''}` : count > 1 ? ` with ${count} series` : ''}.`;
    return `${title ? `${title}. ` : ''}${cap(what)}`;
  },
  keyboardHint: 'Use the arrow keys to explore items, T for a data table and ? for all keyboard shortcuts.',

  shortcutsTitle: 'Keyboard shortcuts',
  shortcuts: ({ sonification }) => [
    ['← / →', 'Previous / next item'],
    ['↑ / ↓', 'Previous / next series'],
    ['Home / End', 'First / last item (with Ctrl: first / last series)'],
    ['Page Up / Page Down', 'Jump a tenth of the items'],
    ['Enter / Space', 'Activate the item'],
    ['Esc', 'Leave item navigation, close panels'],
    ['T', 'Show / hide the data table'],
    ...(sonification ? ([['S', 'Play the series as tones (again to stop)']] as [string, string][]) : []),
    ['?', 'Show / hide these shortcuts'],
  ],
  shortcutsAnnouncement: (rows) => `Keyboard shortcuts. ${rows.map(([k, a]) => `${spokenKeys(k)}: ${a.replace(/ \/ /g, ' or ')}.`).join(' ')}`,
  leftNavigation: 'Left item navigation.',
  itemAnnouncement: ({ item, position, count, series, seriesCount }) => `${item}. ${position} of ${count}.${series ? ` Series ${series} of ${seriesCount}.` : ''}`,
  itemText: ({ series, category, label, value }) => `${series}, ${category ? `${category}, ` : ''}${label ? `${label}, ` : ''}${value}`,

  soundStopped: 'Sound stopped.',
  soundUnavailable: 'Sound is not available in this browser.',
  nothingToPlay: 'Nothing to play.',
  playing: ({ series, count, low, high }) => `Playing ${series}: ${count} tones, low pitch ${low}, high pitch ${high}. Press S to stop.`,

  annotation: 'Annotation',

  toolbar: 'Chart actions',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  resetZoom: 'Reset zoom',
  downloadPng: 'Download PNG',
  downloadSvg: 'Download SVG',
  downloadPdf: 'Download PDF',
  downloadCsv: 'Download CSV',
  downloadXlsx: 'Download spreadsheet (.xlsx)',
  copyImage: 'Copy image',
  print: 'Print',
  fullscreen: 'Full screen',
  zoomRanges: 'Zoom ranges',
  wheelHint: (key) => `Hold ${key} and scroll to zoom`,
  noChange: 'No change',
  moreSeries: (count) => `+${count} more`,
  selectionStats: ({ low, high, mean, count }) => `Low ${low} · High ${high} · Avg ${mean} · ${count} pts`,
  comparisonSeries: ({ series, direction, change, percent, from, to, fromX, toX }) => {
    const how = direction === 'flat' ? 'unchanged' : `${direction} ${change}${percent ? ` (${percent})` : ''}`;
    return fromX !== undefined && toX !== undefined ? `${series} ${how}, from ${from} on ${fromX} to ${to} on ${toX}.` : `${series} ${how}, from ${from} to ${to}.`;
  },
  comparison: ({ from, to, series }) => `${from} to ${to}. ${series.join(' ')}`,

  drillRoot: 'All',
  drillPath: 'Drilldown path',
  drillTopLevel: (label) => `${label} (top level)`,
  drillShowing: (path) => (path.length ? `Showing ${path.join(', ')}. Level ${path.length + 1}. Backspace goes up a level.` : 'Showing the top level.'),

  unsupported: 'D3 does not support this',

  noValue: 'no value',
  values: (count, n) => plural(count, n, 'value'),
  lowest: (v) => `lowest ${v}`,
  highest: (v) => `highest ${v}`,
  trendingUp: 'trending up',
  trendingDown: 'trending down',
  roughlyFlat: 'roughly flat',
  unchanged: 'unchanged',
  change: (direction, amount, percent) => `${direction} ${amount}${percent ? ` (${percent})` : ''}`,
  fromTo: (from, to) => `from ${from} to ${to}`,
  seriesNoValues: (series) => `${series}: no values.`,
  moreSeriesSummary: (n) => `${n} more series.`,
  shareSummary: ({ total, count, n, noun, largest, largestShare, largestValue, smallest, smallestShare }) =>
    `Total ${total} across ${plural(count, n, noun)}. Largest: ${largest}, ${largestShare} (${largestValue}).${smallest !== undefined ? ` Smallest: ${smallest}, ${smallestShare}.` : ''}`,
  shareNone: (noun) => `No ${noun}s.`,
  correlation: ({ strength, sign, r }) => (strength === 'none' && !r ? 'no correlation' : `${strength === 'none' ? 'no clear' : strength}${sign ? ` ${sign}` : ''} correlation (r = ${r})`),
  hierarchyItem: ({ path, value, share, parent, parentShare, children }) =>
    `${path}: ${value}, ${share} of total${parent ? `, ${parentShare} of ${parent}` : ''}${children ? `, group of ${plural(String(children), children, 'item')}` : ''}`,
  hierarchySummary: ({ total, groups, items, largest, largestShare }) =>
    `Total ${total} in ${plural(String(groups), groups, 'group')} and ${plural(String(items), items, 'item')}. Largest group: ${largest}, ${largestShare}.`,
  hierarchyEmpty: 'No items.',
  plural,

  list: (items) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`),
  andMore: (list) => `${list} and more`,
  of: (part, whole) => `${part} of ${whole}`,
  range: (from, to) => `${from} to ${to}`,
  upTo: (v) => `up to ${v}`,
  seriesNone: (series, noun) => `${series}: no ${noun}.`,
  itemNoValues: (name) => `${name}: no values`,
  stackedRange: (from, to) => `stacked from ${from} to ${to}`,
  changeFrom: (change, from) => `${change} from ${from}`,
  changeFromPrevious: (change) => `${change} from previous`,
  errorPlusMinus: (amount, axis) => `${axis ? `${axis} ` : ''}error ± ${amount}`,
  errorInterval: (low, high, axis) => `${axis ? `${axis} ` : ''}interval ${low} to ${high}`,
  pointSize: (size) => `size ${size}`,
  flowItem: (from, to, value) => `From ${from} to ${to}, ${value}`,
  largestFlow: (flow) => `Largest flow: ${flow}.`,
  kindSummary: (kind, summary) => `${{ lollipop: 'Lollipop chart', violin: 'Violin plot', ridgeline: 'Ridgeline plot' }[kind]}. ${summary}`,

  calendarSummary: ({ series, span, days, total, topDay, topValue, topMonth }) =>
    `Calendar of ${series} for ${span}: ${days} with values, total ${total}. Highest day: ${topDay}, ${topValue}. Highest month: ${topMonth}.`,
  calendarEmpty: (span) => `Calendar ${span}: no days with values.`,
  heatmapCell: (value, row, column) => `${value} at ${row}, ${column}`,
  heatmapSummary: ({ rows, columns, lowest, highest }) => `${rows} by ${columns}. Lowest ${lowest}; highest ${highest}.`,
  candleDirection: (d) => d,
  candleItem: ({ x, open, high, low, close, direction, volume }) => `${x}: open ${open}, high ${high}, low ${low}, close ${close}${direction ? `, ${direction}` : ''}${volume ? `, volume ${volume}` : ''}`,
  candleSummary: ({ periods, from, to, open, close, change, high, highAt, low, lowAt, ups, count }) =>
    `${periods} from ${from} to ${to}: opened at ${open} and closed at ${close}, ${change}. High ${high} on ${highAt}, low ${low} on ${lowAt}. ${ups} of ${count} periods closed up.`,
  rangeItem: ({ name, span, progress }) => `${name}: ${span}${progress ? `, ${progress} complete` : ''}`,
  rangeSummary: ({ series, ranges, from, to }) => `${series}: ${ranges} from ${from} to ${to}.`,
  waterfallTotal: (x, value) => `${x}: total ${value}`,
  waterfallStep: ({ x, sign, value, running }) => `${x}: ${sign ? `${sign} ` : ''}${value}, running total ${running}`,
  waterfallSummary: ({ steps, increases, decreases, end, largest, largestValue }) =>
    `${steps}: ${increases} increases and ${decreases} decreases, ending at ${end}.${largest !== undefined ? ` Largest change: ${largest}, ${largestValue}.` : ''}`,
  boxItem: ({ x, min, q1, median, q3, max, outliers }) => `${x}: min ${min}, Q1 ${q1}, median ${median}, Q3 ${q3}, max ${max}${outliers ? `, ${outliers}` : ''}`,
  boxSummary: ({ groups, names, highest, highestAt, lowest, lowestAt }) => `${groups}: ${names}. Highest median ${highest} (${highestAt}), lowest median ${lowest} (${lowestAt}).`,
  contourItem: ({ level, series, band, share }) => `Level ${level}: ${series.toLowerCase()} ${band}, ${share} of the area`,
  contourSummary: ({ series, levels, from, to, peak }) =>
    `Contour plot of ${series.toLowerCase()} with ${levels} from ${from} to ${to}.${peak ? ` The highest level is around x ${peak.x}, y ${peak.y}${peak.areas ? `, in ${peak.areas}` : ''}.` : ''}`,
  hexItem: ({ x, y, value }) => `Hexagon around x ${x}, y ${y}: ${value}`,
  hexSummary: ({ points, hexagons, x, y, value }) => `Hexagonal bins: ${points} points in ${hexagons}; the highest is around x ${x}, y ${y} with ${value}.`,
  histogramItem: ({ series, range, values, share }) => `${series}, ${range}: ${values}, ${share}`,
  histogramSummary: ({ series, values, bins, from, to, largest, largestCount }) => `${series}: ${values} values in ${bins} bins from ${from} to ${to}; the largest bin is ${largest} with ${largestCount}.`,
  histogram2dItem: ({ x, y, value }) => `x ${x}, y ${y}: ${value}`,
  histogram2dSummary: ({ pairs, cells, x, y, count }) => `${pairs} pairs of values in ${cells}; the busiest cell is x ${x}, y ${y} with ${count}.`,
  mapItem: ({ name, value, rank, count }) => `${name}: ${value === undefined ? 'no data' : `${value}, rank ${rank} of ${count}`}`,
  mapSummary: ({ series, regions, highest, highestValue, lowest, lowestValue }) => `${series}: ${regions} with data. Highest ${highest} (${highestValue}), lowest ${lowest} (${lowestValue}).`,
  mapEmpty: (series) => `${series}: no regions with data.`,
  mekkoItem: ({ series, column, value, ofColumn, ofTotal }) => `${series} in ${column}: ${value}, ${ofColumn} of ${column} and ${ofTotal} of the total`,
  mekkoSummary: ({ columns, names, segments, total, widest, widestShare, largest, largestShare }) =>
    `Marimekko chart: ${columns} (${names}) stacked by ${segments}, widths by each column's share of the total ${total}. Widest column: ${widest}, ${widestShare}.${largest !== undefined ? ` Largest segment overall: ${largest}, ${largestShare}.` : ''}`,
  mekkoEmpty: 'Marimekko chart with no values.',
  rowName: (n) => `Row ${n}`,
  parallelSummary: ({ rows, groups, axes, axisNames, relation }) =>
    `Parallel coordinates: ${rows}${groups ? ` in ${groups.count} (${groups.names})` : ''} across ${axes}: ${axisNames}.${relation ? ` Between neighboring axes, ${relation.a} and ${relation.b} relate most: ${relation.correlation}.` : ''}`,
  radarSummary: ({ series, strongest, strongestValue, weakest, weakestValue }) => `${series}: strongest ${strongest} (${strongestValue}), weakest ${weakest} (${weakestValue}).`,
  chordGroup: ({ name, out, outGroups, into, inGroups }) => `${name}: ${out} out to ${outGroups}, ${into} in from ${inGroups}`,
  chordSummary: ({ groups, names, flows, largest }) => `${groups} (${names}) with ${flows}.${largest ? ` ${largest}` : ''}`,
  dumbbellItem: ({ x, start, startValue, end, endValue, change }) => `${x}: ${start} ${startValue}, ${end} ${endValue}${change ? `, ${change}` : ''}`,
  dumbbellStart: 'start',
  dumbbellEnd: 'end',
  dumbbellSummary: ({ start, end, categories, increased, notIncreased, largest, change }) =>
    `Dumbbell chart comparing ${start} and ${end} for ${categories}: ${increased} increased, ${notIncreased} did not. Largest change: ${largest}, ${change}.`,
  slopeStart: 'Before',
  slopeEnd: 'After',
  slopeSummary: ({ start, end, rows, rose, risers, fell, largest, change }) =>
    `Slope chart from ${start} to ${end} for ${rows}: ${rose} rose${risers ? ` (${risers})` : ''}, ${fell} fell. Largest change: ${largest}, ${change}.`,
  scatterSummary: ({ series, points, xFrom, xTo, yFrom, yTo, correlation }) => `${series}: ${points}, x from ${xFrom} to ${xTo}, y from ${yFrom} to ${yTo}, ${correlation}.`,
  distribution: ({ values, median, q1, q3, min, max, skew }) =>
    `${values}, median ${median}, middle half from ${q1} to ${q3}, range ${min} to ${max}${skew ? `, skewed toward ${skew} values` : ''}`,
  distributionSummary: ({ count, series, names, highest, highestAt, lowest, lowestAt, widest }) =>
    `${count} of ${series}: ${names}. Highest median ${highest} (${highestAt}), lowest ${lowest} (${lowestAt}); widest spread: ${widest}.`,
  cellUnit: (unit) => `1 cell = ${unit}`,
  waffleLayout: ({ layout, cells, rows, columns, grids, arcRows, degrees = 360 }) =>
    layout === 'multiples'
      ? `${grids} of ${cells} cells`
      : layout === 'rows'
        ? 'rows of cells'
        : layout === 'columns'
          ? 'columns of cells'
          : layout === 'arc'
            ? `a ${degrees >= 360 ? 'ring' : degrees === 180 ? 'half-circle arc' : `${degrees}° arc`} of ${cells} cells in ${arcRows}`
            : layout === 'circle'
              ? `a circle of ${cells} cells`
              : layout === 'clusters'
                ? 'a block of cells per category'
                : `a ${rows} by ${columns} grid of ${cells} cells`,
  waffleSummary: ({ layout, unit, names, total, largest, largestShare, largestCells, smallest, smallestShare, empty }) =>
    `Waffle chart: ${layout}, each cell ${unit}. ${names} out of ${total}. Largest: ${largest}, ${largestShare} (${largestCells}).${smallest !== undefined ? ` Smallest: ${smallest}, ${smallestShare}.` : ''}${empty ? ` ${empty} empty.` : ''}`,
  waffleEmpty: 'No categories.',
  funnelItem: ({ name, stage, value, ofFirst, ofPrevious }) => `${name}, ${stage ? `stage ${stage}, ` : ''}${value}${ofFirst ? `, ${ofFirst}` : ''}${ofPrevious ? `, ${ofPrevious}` : ''}`,
  funnelSummary: ({ stages, first, firstValue, last, lastValue, overall, drop }) =>
    `${stages} from ${first} (${firstValue}) to ${last} (${lastValue}), ${overall} overall.${drop ? ` Biggest drop: ${drop.from} to ${drop.to}, ${drop.share} continue.` : ''}`,
  funnelEmpty: 'No stages.',
  sankeyNode: ({ name, into, out }) => {
    const parts: string[] = [];
    if (into) parts.push(`${into.value} in from ${into.from}`);
    if (out) parts.push(`${out.value} out to ${out.to}`);
    return `${name}: ${parts.join('; ') || 'no flows'}`;
  },
  sankeySummary: ({ nodes, flows, sources, sinks, largest }) => `${nodes} and ${flows}, from ${sources} to ${sinks}.${largest ? ` ${largest}` : ''}`,
  vennOverlap: ({ label, all, sets, value }) => `${label !== undefined ? `${label}, ` : ''}${all ? 'all of ' : ''}${sets}: ${value}`,
  vennSummary: ({ sets, names, overlaps, largest, largestValue }) => `${sets} (${names}) and ${overlaps}.${largest !== undefined ? ` Largest set: ${largest}, ${largestValue}.` : ''}`,
  bulletItem: ({ name, value, target, meets, difference, share }) =>
    `${name}: ${value}${target === undefined ? '' : meets ? `, meets target ${target} (${difference} above)` : `, below target ${target} by ${difference} (${share} of target)`}`,
  bulletSummary: ({ measures, met, withTarget, below }) => `${measures}${withTarget ? `; ${met} of ${withTarget} meet their target${below ? ` (below: ${below})` : ''}` : ''}.`,
  forceNode: ({ name, group, value, links, count, neighbors }) => `${name}${group ? `, ${group}` : ''}${value ? `, ${value}` : ''}${count ? `, ${links}: ${neighbors}` : ': no links'}`,
  forceHub: (name, links) => `${name} (${links})`,
  forceSummary: ({ nodes, links, groups, hubs }) => `${nodes} and ${links}${groups ? ` in ${groups}` : ''}.${hubs ? ` Most connected: ${hubs}.` : ''}`,
};

/** Key glyphs as words, for announcements. */
function spokenKeys(k: string): string {
  return k.replace('← / →', 'Left and right arrows').replace('↑ / ↓', 'Up and down arrows').replace('Esc', 'Escape').replace('?', 'Question mark').replace(' / ', ' or ');
}

/** The messages of a chart (or anything that may have them, e.g. a plugin's stand-in host): the built-in ones otherwise. */
export function messagesOf(host: { messages?: ChartMessages } | null | undefined): ChartMessages {
  return host?.messages ?? DEFAULT_MESSAGES;
}

const resolved = new WeakMap<Partial<ChartMessages>, ChartMessages>();

/** The built-in messages with `overrides` applied (cached per overrides object). */
export function resolveMessages(overrides?: Partial<ChartMessages> | null): ChartMessages {
  if (!overrides) return DEFAULT_MESSAGES;
  let m = resolved.get(overrides);
  if (!m) {
    m = { ...DEFAULT_MESSAGES };
    for (const [k, v] of Object.entries(overrides)) if (v !== undefined) (m as unknown as Record<string, unknown>)[k] = v;
    resolved.set(overrides, m);
  }
  return m;
}

let active: ChartMessages = DEFAULT_MESSAGES;

/**
 * The messages of the chart whose text is being built. Series summaries and item sentences (`summarize`,
 * `describeItem`) read their fragments from here: the chart sets it for the duration of the call.
 */
export function currentMessages(): ChartMessages {
  return active;
}

/** Runs `fn` with `messages` as the current messages (see `currentMessages`). */
export function withMessages<T>(messages: ChartMessages, fn: () => T): T {
  const prev = active;
  active = messages;
  try {
    return fn();
  } finally {
    active = prev;
  }
}
