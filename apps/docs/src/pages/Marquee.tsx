import MarqueeZoomDemo from '../demos/marquee/MarqueeZoomDemo';
import MarqueeZoomSrc from '../demos/marquee/MarqueeZoomDemo.tsx?raw';
import MarqueeCompareDemo from '../demos/marquee/MarqueeCompareDemo';
import MarqueeCompareSrc from '../demos/marquee/MarqueeCompareDemo.tsx?raw';
import MarqueeOverlayDemo from '../demos/marquee/MarqueeOverlayDemo';
import MarqueeOverlaySrc from '../demos/marquee/MarqueeOverlayDemo.tsx?raw';
import MarqueeSelectDemo from '../demos/marquee/MarqueeSelectDemo';
import MarqueeSelectSrc from '../demos/marquee/MarqueeSelectDemo.tsx?raw';
import MarqueeModesDemo from '../demos/marquee/MarqueeModesDemo';
import MarqueeModesSrc from '../demos/marquee/MarqueeModesDemo.tsx?raw';
import { chartPage } from './MoreCharts';

export const MarqueePage = chartPage(
  'Marquee zoom & selection',
  'Click and drag to select a region of a chart. By default the chart zooms into the selection; it can also keep the selection, report the data inside it, or compare the values at its two ends. Works on bar, line, area and scatter charts, on category, time and numeric axes.',
  [
    { title: 'MarqueeZoomDemo.tsx', code: MarqueeZoomSrc, C: MarqueeZoomDemo, text: 'Add the marquee prop to zoom. Drag across categories or dates; double-click, press Esc or use “Reset zoom” to return. Zooming animates. When an axis also sets zoom: true, Ctrl / ⌘ + wheel (or a plain wheel once the chart has focus) zooms and Shift+drag pans.' },
    {
      title: 'MarqueeCompareDemo.tsx',
      code: MarqueeCompareSrc,
      C: MarqueeCompareDemo,
      text: 'Ready-made comparison: `compare: true` shows the values at both ends of the selection with the change and the % change for every series, green for an increase and red for a decrease. It marks the two points, works while dragging (also with the zoom action), calls `onCompare` with the numbers and announces the result to screen readers. Compare the lowest and highest point instead with `between: "extremes"`, or set `invert` where a decrease is good news (here only for Costs: `invert: ["costs"]`).',
    },
    { title: 'MarqueeOverlayDemo.tsx', code: MarqueeOverlaySrc, C: MarqueeOverlayDemo, text: 'Custom overlay: useMarquee() returns the start and current positions and the selection; draw anything with ChartsSvgLayer. This one shows the values at both ends, the difference and the % change. With `compare` on, `useMarquee().comparison` already holds these numbers.' },
    { title: 'MarqueeSelectDemo.tsx', code: MarqueeSelectSrc, C: MarqueeSelectDemo, text: 'Data selection: with action “select” the rectangle stays and onMarqueeEnd reports the points inside it.' },
    { title: 'MarqueeModesDemo.tsx', code: MarqueeModesSrc, C: MarqueeModesDemo, text: 'Modes: rectangles zoom both axes of a scatter chart; horizontal bars select along the category axis.' },
  ],
  [
    { name: 'marquee', type: 'boolean | MarqueeOptions', description: 'Enables the marquee (loaded on demand). true = zoom into the selection.' },
    { name: 'action', type: "'zoom' | 'select' | 'none'", default: "'zoom'", description: 'Zoom into the selection, keep it as a selection, or only report it.' },
    { name: 'mode', type: "'x' | 'y' | 'xy'", default: 'auto', description: "'xy' for scatter, 'y' for horizontal bars, otherwise 'x'." },
    { name: 'modifier', type: "'none' | 'shift'", default: "'none'", description: 'Key required to start a selection. With none, Shift+drag pans a zoomed chart.' },
    { name: 'preventTooltip / preventHighlight', type: 'boolean', default: 'true', description: 'Hide tooltips and hover highlight while dragging.' },
    {
      name: 'overlay / labels',
      type: 'boolean',
      default: 'true',
      description: 'Selection rectangle and the value badges at its edges (labels default to off with compare). The compare badge shows either way.',
    },
    { name: 'persist', type: 'boolean', default: 'true', description: 'Keep the selection after release (select action). Click empty space or press Esc to clear.' },
    { name: 'resetButton', type: 'boolean', default: 'true', description: '“Reset zoom” chip while zoomed by the marquee.' },
    { name: 'minSize', type: 'number', default: '6', description: 'Smallest drag (px) that counts; shorter drags are clicks.' },
    { name: 'compare', type: 'boolean | MarqueeCompareOptions', default: 'false', description: 'Badge with the values at both ends, the change and the % change per series, markers on the compared points, and an announcement.' },
    { name: 'compare.between', type: "'ends' | 'extremes'", default: "'ends'", description: 'First and last point in the selection, or its lowest and highest (in time order).' },
    {
      name: 'compare.series / maxSeries',
      type: 'string[] / number',
      default: 'all / 4',
      description: 'Series to compare, and how many the badge lists (fewer when the plot is short; the rest are summed up as "+N more").',
    },
    {
      name: 'compare.upColor / downColor / flatColor / invert',
      type: 'color / boolean | string[]',
      default: 'green / red / muted text / false',
      description:
        'Colors of good, bad and no change (the defaults keep 4.5:1 contrast on the badge in light and dark themes); `invert` makes a decrease the good direction, for every series or the listed series ids.',
    },
    { name: 'compare.percent / stats / markers', type: 'boolean', default: 'true / false / true', description: '% change, lowest / highest / average over the selection, point markers with a dashed connector.' },
    {
      name: 'compare.position / format / announce',
      type: "'top' | 'bottom' / (v, seriesId) => string / boolean",
      default: "'top' / series format / true",
      description: 'Preferred badge side (it moves to the other side rather than cover the compared points), value formatting, screen-reader announcement on release.',
    },
    {
      name: 'onCompare(comparison)',
      type: '(MarqueeComparison | null) => void',
      description:
        'Called when the result changes: per series from / to points, change, percent, direction, min, max, mean and their formatted text, the x span, plus a sentence. With the zoom action it reports the zoomed range; null when the selection is cleared.',
    },
    { name: 'compareSelection(chart, selection, options)', type: 'MarqueeComparison | null', description: 'The same calculation, for custom overlays and other hosts.' },
    { name: 'onMarquee(state)', type: '(MarqueeState | null) => void', description: 'Every change: start / current pixels, active flag, the selection and (with compare) the comparison.' },
    { name: 'onMarqueeEnd(selection)', type: '(MarqueeSelection | null) => void', description: 'After a drag: x / y ranges (values or categories) and the items inside.' },
    { name: 'useMarquee()', type: 'MarqueeState | null', description: 'Hook for custom overlays inside a chart (use with ChartsSvgLayer).' },
  ],
);
