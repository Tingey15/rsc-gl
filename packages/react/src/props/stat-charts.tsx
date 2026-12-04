import { forwardRef, useMemo, type ForwardRefExoticComponent, type RefAttributes } from 'react';
import {
  calendarSeries,
  contourSeries,
  dumbbellSeries,
  forceDragPlugin,
  forceSeries,
  hexbinSeries,
  lollipopSeries,
  marimekkoSeries,
  parallelSeries,
  ridgelineSeries,
  slopeSeries,
  violinSeries,
  type AxisOptions,
  type CalendarSeriesOptions,
  type ChartOptions,
  type ChartPlugin,
  type ContourSeriesOptions,
  type DumbbellSeriesOptions,
  type ForceSeriesOptions,
  type HexbinSeriesOptions,
  type LegendOptions,
  type LollipopSeriesOptions,
  type MarimekkoSeriesOptions,
  type ParallelSeriesOptions,
  type RidgelineSeriesOptions,
  type SeriesDefinition,
  type SlopeSeriesOptions,
  type ViolinSeriesOptions,
} from '@rsc-gl/core';
import { GLChart, type ChartHandle } from '../GLChart';
import { commonOptions, withPlugins, type CommonChartProps } from './common';

type NoType<T> = Omit<T, 'type'>;

/** Props of a statistical chart component: the shared chart props plus its series. */
export type StatChartProps<O> = CommonChartProps & { series: NoType<O>[] };

interface FactoryConfig<O> {
  legend?: boolean | LegendOptions;
  /** Default axes (the user's axes replace them). */
  axes?: (p: StatChartProps<O>) => { xAxis?: AxisOptions[]; yAxis?: AxisOptions[] };
  /** Charts without shared axes hide the grid. */
  noGrid?: boolean;
  /** Default series options (the user's options win). */
  seriesDefaults?: Partial<NoType<O>>;
  /** Plugins the chart type needs (node dragging), added after the user's. */
  plugins?: () => ChartPlugin[];
}

/**
 * Builds a props-driven chart component for one series type, registering only that series
 * definition so unused types are tree-shaken.
 */
function statChart<O extends { type: string }>(def: SeriesDefinition<any>, displayName: string, cfg: FactoryConfig<O> = {}) {
  const TYPES = [def];
  const C = forwardRef<ChartHandle, StatChartProps<O>>(function StatChart(p, ref) {
    const own = useMemo(() => cfg.plugins?.() ?? [], []);
    const axes = cfg.axes?.(p) ?? {};
    const options: ChartOptions = {
      ...commonOptions(p, { legend: true }),
      legend: p.hideLegend ? false : p.legend && typeof cfg.legend === 'object' ? { ...cfg.legend, ...p.legend } : (p.legend ?? cfg.legend ?? true),
      xAxis: p.xAxis ?? axes.xAxis,
      yAxis: p.yAxis ?? axes.yAxis,
      grid: p.grid ?? (cfg.noGrid ? { horizontal: false, vertical: false } : undefined),
      series: p.series.map((s) => ({ ...cfg.seriesDefaults, ...s, type: def.type }) as never),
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
        renderTooltip={p.renderTooltip}
        slots={p.slots}
        slotProps={p.slotProps}
        serverSvg={p.serverSvg}
        onBackend={p.onBackend}
        plugins={withPlugins(options, own.length ? [...(p.plugins ?? []), ...own] : p.plugins)}
      >
        {p.children}
      </GLChart>
    );
  });
  C.displayName = displayName;
  return C as ForwardRefExoticComponent<StatChartProps<O> & RefAttributes<ChartHandle>>;
}

/** Distribution per category as a mirrored density curve, with a box or quartile lines inside. */
export const ViolinChart = /*#__PURE__*/ statChart<ViolinSeriesOptions>(violinSeries, 'ViolinChart', { legend: false });

/** x / y points counted into hexagons, colored by count (or the sum or mean of a value). */
export const HexbinChart = /*#__PURE__*/ statChart<HexbinSeriesOptions>(hexbinSeries, 'HexbinChart', { legend: { position: 'right' }, noGrid: true });

/** Filled bands and lines of equal density (from x / y points) or of equal value (from a grid). */
export const ContourChart = /*#__PURE__*/ statChart<ContourSeriesOptions>(contourSeries, 'ContourChart', { legend: { position: 'right' }, noGrid: true });

/** A cell per day in week columns and weekday rows, a block per year. */
export const CalendarChart = /*#__PURE__*/ statChart<CalendarSeriesOptions>(calendarSeries, 'CalendarChart', { legend: { position: 'bottom' }, noGrid: true });

/** One vertical axis per dimension; each row a line through its values. */
export const ParallelCoordinatesChart = /*#__PURE__*/ statChart<ParallelSeriesOptions>(parallelSeries, 'ParallelCoordinatesChart', { legend: { position: 'bottom' }, noGrid: true });

/** 100% stacked columns whose widths follow each column's total. */
export const MarimekkoChart = /*#__PURE__*/ statChart<MarimekkoSeriesOptions>(marimekkoSeries, 'MarimekkoChart', { legend: { position: 'bottom' }, noGrid: true });

/** A stem and a dot per category: a lighter bar chart. */
export const LollipopChart = /*#__PURE__*/ statChart<LollipopSeriesOptions>(lollipopSeries, 'LollipopChart', { legend: false });

/** Two values per category joined by a rule. */
export const DumbbellChart = /*#__PURE__*/ statChart<DumbbellSeriesOptions>(dumbbellSeries, 'DumbbellChart', { legend: { position: 'top' }, axes: () => ({ yAxis: [{ disableLine: true, disableTicks: true }] }) });

/** Each row a line from a "before" to an "after" column, labelled at both ends. */
export const SlopeChart = /*#__PURE__*/ statChart<SlopeSeriesOptions>(slopeSeries, 'SlopeChart', {
  legend: false,
  axes: () => ({ xAxis: [{ position: 'top', disableLine: true, disableTicks: true }], yAxis: [{ position: 'none' }] }),
  noGrid: true,
});

/** Density curves per category, stacked down the chart and overlapping (a joy plot). */
export const RidgelineChart = /*#__PURE__*/ statChart<RidgelineSeriesOptions>(ridgelineSeries, 'RidgelineChart', {
  legend: false,
  axes: () => ({ yAxis: [{ disableLine: true, disableTicks: true }] }),
});

/** A force-directed network: nodes colored by group and sized by value, links by value. Nodes can be dragged (and stay pinned). */
export const ForceGraphChart = /*#__PURE__*/ statChart<ForceSeriesOptions>(forceSeries, 'ForceGraphChart', { legend: { position: 'bottom' }, noGrid: true, plugins: () => [forceDragPlugin()] });
