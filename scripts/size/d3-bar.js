// Only the D3 modules a hand-written interactive bar chart needs (tree-shaken D3).
import { select } from 'd3-selection';
import { scaleBand, scaleLinear } from 'd3-scale';
import { axisBottom, axisLeft } from 'd3-axis';
import 'd3-transition';
export default [select, scaleBand, scaleLinear, axisBottom, axisLeft];
