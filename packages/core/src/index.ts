export { Chart, dataTableLabel, type ChartConfig } from './chart/chart';
export type { ChartPlugin, PlotPoint } from './chart/plugin';
export {
  getSyncGroup,
  findSyncGroup,
  SyncGroup,
  type SyncHover,
  type SyncZoom,
  type SyncValueKind,
  type LinkedSelection,
  type LinkedSelectionEntry,
} from './chart/sync';
export { DEFAULT_MESSAGES, resolveMessages, type ChartMessages } from './i18n/messages';
export * from './plugins/index';
export { trend, polyfit } from './data/regression';
export { lttb, minmax, m4, sampleIndices, type SamplingMethod } from './data/sampling';
export { renderToSVGString, type RenderToSvgConfig } from './svg/ssr';
export { gpuMinMaxIndices, decimateInWorker } from './data/offload';
export {
  binPoints2D,
  binPoints2DSync,
  binIndexer,
  gridEdges,
  usesGpuBinning,
  createBinningWorker,
  GPU_BINNING_THRESHOLD,
  type BinningMode,
  type BinGrid2D,
  type BinEdges2D,
  type BinPoints2D,
  type BinPoints2DOptions,
  type BinPoints2DResult,
  type BinningWorker,
  type BinningHost,
} from './data/gpu-binning';
export { GlyphAtlas, type Glyph } from './text/glyph-atlas';
export { SvgContext } from './svg/svg-context';
export { RenderEngine, type Renderable, type RenderEngineOptions } from './engine/render-engine';
export { isD3Backend, isVectorDevice, type VectorDevice, type VectorRenderer, type VectorScene } from './engine/vector';
export { hlFade, hlMatch, nodesToString, NO_HIGHLIGHT, type HighlightState, type SvgGradient, type SvgNode } from './svg/nodes';
export { D3_UNSUPPORTED_TITLE, unsupportedNotice } from './components/unsupported';
export * from './types';

// Series definitions (import only what you use).
export { barSeries } from './series/bar';
export { lineSeries, areaSeries } from './series/line';
export { scatterSeries } from './series/scatter';
export { pieSeries } from './series/pie';
export { heatmapSeries, candlestickSeries, rangeBarSeries, waterfallSeries, boxplotSeries, boxStats } from './series/cartesian-extra';
export {
  histogramSeries,
  histogramBins,
  binValues,
  binCount,
  niceEdges,
  computeEdges,
  countBins,
  kernelDensity,
  formatHistogramValue,
  type HistogramSeriesOptions,
  type HistogramDatum,
  type HistogramBins,
  type HistogramGroupBins,
  type HistogramBinMethod,
  type HistogramNormalize,
  type HistogramDensityCurveOptions,
  type BinOptions,
} from './series/histogram';
export { histogram2dSeries, binValues2D, type Histogram2DSeriesOptions, type Histogram2DDatum, type Histogram2DBins } from './series/histogram2d';
export { funnelSeries, treemapSeries, sankeySeries, vennSeries, bulletSeries } from './series/standalone';
export { radarSeries, sunburstSeries, chordSeries, radialBarSeries } from './series/polar';
export { mapSeries } from './series/map';
export { morphSeries, type MorphSeriesOptions } from './series/morph';
export { waffleSeries, waffleAllocation, waffleCounts, waffleArcRows, type WaffleSeriesOptions, type WaffleLayout, type WaffleEnter, type WaffleOrigin, type WaffleAllocation } from './series/waffle';
export {
  forceSeries,
  forceDragPlugin,
  forceGraph,
  forceRendererOf,
  ForceSimulation,
  QuadTree,
  manyBodyExact,
  manyBodyBarnesHut,
  type ForceSeriesOptions,
  type ForceNode,
  type ForceLink,
  type ForceGraph,
  type ForceLayoutInfo,
  type ForceSimulationOptions,
} from './series/force';
// Statistical and specialty charts: violin, hexbin, contour, calendar, parallel coordinates, marimekko and presets.
export { violinSeries, densityStats, silverman, scott, type ViolinSeriesOptions, type DensityStats, type KdeKernel } from './series/violin';
export { hexbinSeries, hexbin, hexCell, hexCenter, sequentialRamp, type HexbinSeriesOptions, type HexbinDatum, type HexGrid, type HexBin, type SequentialColorOptions } from './series/hexbin';
export { contourSeries, isolines, isobandTriangles, density2D, contourThresholds, type ContourSeriesOptions, type ContourGrid, type ContourBandDatum, type IsoLine } from './series/contour';
export { calendarSeries, calendarDay, calendarCell, type CalendarSeriesOptions, type CalendarDatum, type CalendarDay } from './series/calendar';
export { parallelSeries, parallelScales, type ParallelSeriesOptions, type ParallelDimension, type ParallelScale } from './series/parallel';
export { marimekkoSeries, marimekkoLayout, type MarimekkoSeriesOptions } from './series/marimekko';
export { lollipopSeries, dumbbellSeries, slopeSeries, ridgelineSeries, type LollipopSeriesOptions, type DumbbellSeriesOptions, type SlopeSeriesOptions, type RidgelineSeriesOptions } from './series/presets';
export { GeomRenderer, type GeomOutput, type GeomHit, type GeomLabel, type GeomLine } from './series/geom-renderer';
export { MeshMark, fan, strip, hitTriangles, type MeshItem } from './marks/mesh-mark';
export * from './types-extra';
export type { SeriesDefinition, SeriesRenderer, ResolvedSeries, SeriesPoint, LayoutContext, HitResult, LegendEntry, ResolvedAxis } from './series/types';
export type { DescribeContext } from './series/types';
export { injectStyles, applyDataStyles } from './components/styles';
export { valueText, percentText, listText, seriesSummary, shareSummary, trendText, correlation, correlationText, genericItemText } from './a11y/describe';

// Building blocks for custom series and other renderers (e.g. 3D).
export { RectMark, type RectAttrs } from './marks/rect-mark';
export { PointMark, SYMBOL_SHAPES, symbolShapeId, type PointAttrs } from './marks/point-mark';
export { SegmentMark, writeSegmentInstance, type SegmentAttrs } from './marks/segment-mark';
export { ArcMark, type ArcAttrs } from './marks/arc-mark';
export { LineMark, AreaMark, type PathPoint, type PathColumns } from './marks/path-mark';
export {
  AUTO_PATTERNS,
  resolvePattern,
  patternFill,
  legendPatterns,
  type PatternType,
  type PatternOptions,
  type PatternInput,
  type PatternsMode,
  type PatternItemContext,
  type SeriesPatternOption,
  type MarkPattern,
} from './marks/pattern';
export { InstanceMark, packColor, type MarkItem, type FrameState } from './marks/instance-mark';
export { COMMON_UNIFORMS, GLSL_LIB, WGSL_LIB, IDENTITY_VIEW, applyView, composeView, invertView, type ViewTransform } from './marks/shader-lib';

export { createScale, isOrdinal, isTimeScale, type ChartScale, type ScaleType, type DomainValue } from './scales/scales';
export {
  getFormatter,
  inferGranularity,
  currencyFor,
  type Formatter,
  type NumberFormat,
  type TimeGranularity,
  type ValueFormatter,
  type LocaleInput,
  type LocaleOptions,
  type NumberFormatOptions,
} from './format/format';
export {
  ease,
  EASING_ID,
  resolveTransition,
  DEFAULT_TRANSITION,
  prefersReducedMotion,
  systemPrefersReducedMotion,
  setReducedMotionPolicy,
  type EasingName,
  type TransitionOptions,
} from './animation/easing';
export {
  resolveColor,
  resolvePalette,
  rgbaToCss,
  parseCss,
  PALETTES,
  CATEGORICAL_16,
  getInterpolator,
  contrastText,
  getColorValue,
  colorSchemes,
  getColorSchemeColors,
  type ColorSchemeName,
} from './theme/colors';
export { systemColorScheme, resolveColorScheme, requestedColorScheme, watchColorScheme, type ColorSchemeOption, type ThemeOption } from './theme/theme';
export { getTheme, LIGHT_THEME, DARK_THEME, LINE_TYPES, LINE_WIDTHS, SYMBOL_SIZES, resolveLineType, resolveLineWidth, resolveSymbolSize, type ChartTheme, type LineType, type LineWidth, type SymbolSize } from './theme/theme';
export { facetBy, sharedExtent, niceExtent, type Facet } from './data/facet';
export { exportRows, serializeRows, type DataExportFormat, type TextExportFormat } from './data/export';
export { toXlsx, zipStore, XLSX_MIME } from './data/xlsx';
export { axisAnnotationBoxes, groupRuns, type AxisAnnotationBox } from './components/axis-extras';
export { loadImage, onImageLoad } from './components/images';
export type { ChartEvent } from './chart/chart';
export type { AxisLayout, AxisBox, CartesianLayout, AxisTick } from './components/axes';
export { axisLabelBoxes, hitAxisLabel, axisTitleLines, axisTitleText, type AxisLabelBox, type AxisLabelAlign, type AxisLabelFontWeight } from './components/axes';
export { radialLineSeries, type RadialLineSeriesOptions } from './series/radial-line';
export { startChartWorker, type ChartWorkerConfig, type WorkerChartApi } from './worker/runtime';
export { WorkerChart, type WorkerChartOptions } from './worker/host';
export { cloneable } from './worker/protocol';
export { buildScene, type Scene, type SceneInput } from './chart/scene';
export { hydrateChart, withoutEntrance } from './svg/hydrate';
export { minOf, maxOf, appendAll } from './data/extent';
export {
  exportSvg,
  exportPng,
  rasterizeSvg,
  buildSvgDocument,
  collectExportNodes,
  fontToDataUrl,
  downloadBlob,
  printSvg,
  pageBreaks,
  maxRasterScale,
  type ExportNode,
  type ExportableChart,
  type ExportSvgOptions,
  type ExportSvgResult,
  type PageBlock,
  type ExportProgress,
  type FontSource,
  type EmbeddedFont,
  type RasterizeOptions,
  type RasterizeResult,
  type ComposedItem,
  type SvgDocumentSpec,
} from './export/compose';
export { svgToPdf, svgToPdfCompressed, exportPdf, type SvgToPdfOptions, type ExportPdfOptions, type ExportPdfResult } from './export/pdf';
