import { forwardRef, useMemo, useRef, useState, type ForwardRefExoticComponent, type RefAttributes } from 'react';
import {
  boxplotSeries,
  bulletSeries,
  drilldownPlugin,
  type DrilldownBreadcrumbOptions,
  candlestickSeries,
  chordSeries,
  funnelSeries,
  heatmapSeries,
  histogramBins,
  histogramSeries,
  histogram2dSeries,
  type Histogram2DSeriesOptions,
  type HistogramSeriesOptions,
  type TooltipOptions,
  mapSeries,
  morphSeries,
  type MorphSeriesOptions,
  radarSeries,
  radialBarSeries,
  radialLineSeries,
  type RadialLineSeriesOptions,
  rangeBarSeries,
  sankeySeries,
  sunburstSeries,
  treemapSeries,
  vennSeries,
  waffleSeries,
  type WaffleSeriesOptions,
  waterfallSeries,
  type AxisOptions,
  type BoxplotSeriesOptions,
  type BulletSeriesOptions,
  type CandlestickSeriesOptions,
  type ChartOptions,
  type ChordSeriesOptions,
  type FunnelSeriesOptions,
  type HeatmapSeriesOptions,
  type LegendOptions,
  type MapSeriesOptions,
  type RadarSeriesOptions,
  type RadialBarSeriesOptions,
  type RangeBarSeriesOptions,
  type SankeySeriesOptions,
  type SeriesDefinition,
  type SunburstSeriesOptions,
  type TreemapSeriesOptions,
  type VennSeriesOptions,
  type WaterfallSeriesOptions,
} from '@rsc-gl/core';
import { GLChart, type ChartHandle } from '../GLChart';
import { commonOptions, withPlugins, type CommonChartProps } from './common';

type NoType<T> = Omit<T, 'type'>;

interface FactoryConfig<P> {
  legend?: boolean | LegendOptions;
  axes?: (p: P) => { xAxis?: AxisOptions[]; yAxis?: AxisOptions[] };
  /** Charts without axes hide the grid. */
  noGrid?: boolean;
}

/**
 * Builds a props-driven chart component for one series type. Each component
 * registers only its own series definition, so unused types are tree-shaken.
 */
function seriesChart<O extends { type: string }>(def: SeriesDefinition<any>, displayName: string, cfg: FactoryConfig<CommonChartProps & { series: NoType<O>[] }> = {}) {
  const TYPES = [def];
  const C = forwardRef<ChartHandle, CommonChartProps & { series: NoType<O>[] }>(function SeriesChart(p, ref) {
    const axes = cfg.axes?.(p) ?? {};
    const options: ChartOptions = {
      ...commonOptions(p, { legend: true }),
      // A legend object fills in over the chart's defaults (`{ responsive: false }` keeps a pie's legend at the right).
      legend: p.hideLegend ? false : p.legend && typeof cfg.legend === 'object' ? { ...cfg.legend, ...p.legend } : (p.legend ?? cfg.legend ?? true),
      xAxis: p.xAxis ?? axes.xAxis,
      yAxis: p.yAxis ?? axes.yAxis,
      grid: p.grid ?? (cfg.noGrid ? { horizontal: false, vertical: false } : undefined),
      series: p.series.map((s) => ({ ...s, type: def.type }) as never),
    };
    return (
      <GLChart
        ref={ref}
        options={options}
        seriesTypes={TYPES}
        width={p.width}
        height={p.height}
        className={p.className}
        style={p.style}
        renderTooltip={p.renderTooltip} slots={p.slots} slotProps={p.slotProps} serverSvg={p.serverSvg}
        onBackend={p.onBackend}
        plugins={withPlugins(options, p.plugins)}
      >
        {p.children}
      </GLChart>
    );
  });
  C.displayName = displayName;
  return C as ForwardRefExoticComponent<CommonChartProps & { series: NoType<O>[] } & RefAttributes<ChartHandle>>;
}

/* Cartesian */
export const HeatmapChart = /*#__PURE__*/ seriesChart<HeatmapSeriesOptions>(heatmapSeries, 'HeatmapChart', {
  legend: { position: 'right' },
  axes: () => ({ xAxis: [{ disableTicks: true }], yAxis: [{ disableTicks: true, disableLine: true }] }),
  noGrid: true,
});
export const CandlestickChart = /*#__PURE__*/ seriesChart<CandlestickSeriesOptions>(candlestickSeries, 'CandlestickChart', { legend: false });
export const RangeBarChart = /*#__PURE__*/ seriesChart<RangeBarSeriesOptions>(rangeBarSeries, 'RangeBarChart');
/** Gantt timelines: horizontal range bars on a time axis. */
export const GanttChart = /*#__PURE__*/ forwardRef<ChartHandle, CommonChartProps & { series: NoType<RangeBarSeriesOptions>[] }>(function GanttChart(p, ref) {
  return <RangeBarChart ref={ref} {...p} hideLegend={p.hideLegend ?? true} grid={p.grid ?? { vertical: true }} series={p.series.map((s) => ({ layout: 'horizontal', showLabels: true, ...s }))} />;
});
export const WaterfallChart = /*#__PURE__*/ seriesChart<WaterfallSeriesOptions>(waterfallSeries, 'WaterfallChart', { legend: false });
export const BoxplotChart = /*#__PURE__*/ seriesChart<BoxplotSeriesOptions>(boxplotSeries, 'BoxplotChart');

export type HistogramChartProps = CommonChartProps & { series: NoType<HistogramSeriesOptions>[] };

/** Bin edges and group count of the first series (cached by the engine, so this is cheap). */
function histogramShape(p: HistogramChartProps) {
  let groups = 0;
  let edges: Float64Array | null = null;
  for (const s of p.series) {
    const b = histogramBins(s, { dataset: p.dataset });
    groups += b.groups.length;
    edges ??= b.edges;
  }
  return { groups, edges: edges ?? new Float64Array(0) };
}

const HistogramBase = /*#__PURE__*/ seriesChart<HistogramSeriesOptions>(histogramSeries, 'HistogramChart');

/** Default axis settings under the user's first axis (the user's values win). */
const mergeFirst = (user: AxisOptions[] | undefined, defaults: AxisOptions): AxisOptions[] => (user?.length ? user.map((a, i) => (i === 0 ? { ...defaults, ...a } : a)) : [defaults]);

/**
 * Distribution of raw values: binning (count, thresholds or a rule), counts, shares or
 * densities, cumulative bins, grouped overlay or stacked layouts, and a density curve.
 */
export const HistogramChart = /*#__PURE__*/ forwardRef<ChartHandle, HistogramChartProps>(function HistogramChart(p, ref) {
  const { groups, edges } = histogramShape(p);
  const n = edges.length - 1;
  const s = p.series[0];
  // The x axis spans the bin edges exactly; with few bins the ticks sit on the edges.
  const xAxis = mergeFirst(p.xAxis, n > 0 ? { min: edges[0], max: edges[n], tickValues: n <= 12 ? Array.from(edges) : undefined } : {});
  const fraction = !!s && (s.normalize === 'percent' || (s.normalize === 'density' && !!s.cumulative));
  const yAxis = fraction ? mergeFirst(p.yAxis, { labelFormat: 'percentage' }) : p.yAxis;
  const user = p.tooltip || undefined;
  // Each tooltip row names its bin range, so the axis value header (the bin midpoint) is dropped.
  const tooltip: TooltipOptions | false =
    p.tooltip === false
      ? false
      : {
          ...user,
          filter: (ctx) => {
            ctx.axisLabel = undefined;
            return user?.filter ? user.filter(ctx) : true;
          },
        };
  return <HistogramBase ref={ref} {...p} xAxis={xAxis} yAxis={yAxis} hideLegend={p.hideLegend ?? groups < 2} tooltip={tooltip} />;
});
HistogramChart.displayName = 'HistogramChart';

/**
 * 2D histogram: two numeric variables binned into a grid, each cell colored by its count
 * (a heatmap on continuous axes). Pass rows with `xField` / `yField`, or `x` / `y` arrays.
 */
export const Histogram2DChart = /*#__PURE__*/ seriesChart<Histogram2DSeriesOptions>(histogram2dSeries, 'Histogram2DChart', {
  legend: { position: 'right' },
  noGrid: true,
});

/* Standalone layouts */
export const FunnelChart = /*#__PURE__*/ seriesChart<FunnelSeriesOptions>(funnelSeries, 'FunnelChart', { legend: { position: 'right' }, noGrid: true });

/** Drilldown settings of `TreemapChart` / `SunburstChart` (`drilldown={true}` uses the defaults). */
export interface DrilldownProp {
  /** Controlled path: node names from the root's children down. Update it from `onDrill`. */
  path?: string[];
  /** Starting path when uncontrolled. Default `[]` (the whole hierarchy). */
  defaultPath?: string[];
  /** Called with the new path after every drill (click, breadcrumb, Backspace / Escape, Enter). */
  onDrill?: (path: string[]) => void;
  /** The breadcrumb above the plot; false hides it. Fixed when the chart mounts. */
  breadcrumb?: boolean | DrilldownBreadcrumbOptions;
}

type HierarchyProps<O> = CommonChartProps & {
  series: NoType<O>[];
  /**
   * Click a node to zoom into it, with an accessible breadcrumb (and Backspace / Escape) to go back up;
   * tiles and arcs morph between levels. Drives the first series through its `focus` option.
   */
  drilldown?: boolean | DrilldownProp;
};

/** Adds the `drilldown` prop: the path is React state (or controlled), passed to the first series as `focus`. */
function withDrilldown<O extends { focus?: string[]; cursor?: string }>(Base: ForwardRefExoticComponent<CommonChartProps & { series: NoType<O>[] } & RefAttributes<ChartHandle>>, displayName: string) {
  const C = forwardRef<ChartHandle, HierarchyProps<O>>(function HierarchyChart({ drilldown, ...p }, ref) {
    const cfg = drilldown === true ? {} : drilldown || null;
    const [own, setOwn] = useState<string[]>(() => cfg?.defaultPath ?? []);
    const latest = useRef(cfg);
    latest.current = cfg;
    const enabled = !!cfg;
    const plugin = useMemo(
      () =>
        enabled
          ? drilldownPlugin({
              breadcrumb: latest.current?.breadcrumb,
              setPath: (next) => {
                if (latest.current?.path === undefined) setOwn(next);
              },
              onDrill: (next) => latest.current?.onDrill?.(next),
            })
          : null,
      [enabled],
    );
    if (!cfg || !plugin) return <Base ref={ref} {...p} />;
    const path = cfg.path ?? own;
    const series = p.series.map((s, i) => (i === 0 ? { cursor: 'pointer', ...s, focus: path } : s));
    return <Base ref={ref} {...p} series={series} plugins={[...(p.plugins ?? []), plugin]} />;
  });
  C.displayName = displayName;
  return C;
}

/** Hierarchy as nested rectangles. `drilldown` zooms into clicked groups with a breadcrumb back up. */
export const TreemapChart = /*#__PURE__*/ withDrilldown<TreemapSeriesOptions>(
  /*#__PURE__*/ seriesChart<TreemapSeriesOptions>(treemapSeries, 'TreemapChartBase', { legend: { position: 'bottom' }, noGrid: true }),
  'TreemapChart',
);
export const SankeyChart = /*#__PURE__*/ seriesChart<SankeySeriesOptions>(sankeySeries, 'SankeyChart', { legend: false, noGrid: true });
export const VennChart = /*#__PURE__*/ seriesChart<VennSeriesOptions>(vennSeries, 'VennChart', { noGrid: true });
export const BulletChart = /*#__PURE__*/ seriesChart<BulletSeriesOptions>(bulletSeries, 'BulletChart', { legend: false, noGrid: true });

/* Polar */
export const RadarChart = /*#__PURE__*/ seriesChart<RadarSeriesOptions>(radarSeries, 'RadarChart', { noGrid: true });
/** Hierarchy as concentric rings. `drilldown` zooms into clicked arcs; the center goes back up. */
export const SunburstChart = /*#__PURE__*/ withDrilldown<SunburstSeriesOptions>(
  /*#__PURE__*/ seriesChart<SunburstSeriesOptions>(sunburstSeries, 'SunburstChartBase', { legend: { position: 'right' }, noGrid: true }),
  'SunburstChart',
);
export const ChordChart = /*#__PURE__*/ seriesChart<ChordSeriesOptions>(chordSeries, 'ChordChart', { legend: { position: 'right' }, noGrid: true });
export const RadialBarChart = /*#__PURE__*/ seriesChart<RadialBarSeriesOptions>(radialBarSeries, 'RadialBarChart', { legend: { position: 'right' }, noGrid: true });
export const MapChart = /*#__PURE__*/ seriesChart<MapSeriesOptions>(mapSeries, 'MapChart', { legend: { position: 'bottom' }, noGrid: true });

/** Bar, pie, donut and radial layouts of the same data; switching morphs the shapes on the GPU. */
export const MorphChart = /*#__PURE__*/ seriesChart<MorphSeriesOptions>(morphSeries, 'MorphChart', { legend: false, noGrid: true });

/**
 * Part-to-whole as a grid of cells: one shared waffle, one per category (`layout: 'multiples'`), bars of cells
 * (`'bars'`), a half arc or parliament chart (`'arc'`), a round waffle (`'circle'`) or a block per category
 * (`'clusters'`). Unit charts (`unit`), goals (`total`), partial cells, fill order and custom entrances.
 */
export const WaffleChart = /*#__PURE__*/ seriesChart<WaffleSeriesOptions>(waffleSeries, 'WaffleChart', { legend: { position: 'right' }, noGrid: true });

/** Lines and areas in polar coordinates (categorical or continuous angles, spirals). */
export const RadialLineChart = /*#__PURE__*/ seriesChart<RadialLineSeriesOptions>(radialLineSeries, 'RadialLineChart', { legend: { position: 'bottom' }, noGrid: true });
