// The legacy chart library with the components a bar chart with a tooltip needs.
// Its renderer (vega, vega-lite) is bundled; its UI framework peer is external (see size.mjs).
import { Axis, Bar, Chart, ChartTooltip } from '@adobe/react-spectrum-charts';
export default [Axis, Bar, Chart, ChartTooltip];
