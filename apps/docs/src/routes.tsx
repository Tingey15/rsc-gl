import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { Support } from './components/docs';

/** A route component whose code loads on first visit. */
export type LazyPage = LazyExoticComponent<ComponentType> & { preload(): void };

/** Lazily loads one export of a page module (a module shared by several routes loads once). */
function page<M>(load: () => Promise<M>, name: keyof M & string): LazyPage {
  const C = lazy(() => load().then((m) => ({ default: m[name] as ComponentType }))) as LazyPage;
  C.preload = () => void load().catch(() => {});
  return C;
}

const loadingModule = () => import('./pages/Loading');
const barsModule = () => import('./pages/Bars');
const chartPagesModule = () => import('./pages/ChartPages');
const threeDModule = () => import('./pages/ThreeD');
const accessibilityModule = () => import('./pages/Accessibility');
const featuresModule = () => import('./pages/Features');
const moreChartsModule = () => import('./pages/MoreCharts');
const advancedModule = () => import('./pages/Advanced');
const compositionModule = () => import('./pages/Composition');
const threeDMoreModule = () => import('./pages/ThreeDMore');
const whyGpuModule = () => import('./pages/WhyGpu');
const histogramModule = () => import('./pages/Histogram');
const marqueeModule = () => import('./pages/Marquee');
const linkedChartsModule = () => import('./pages/LinkedCharts');
const benchmarkModule = () => import('./pages/Benchmark');
const dashboardModule = () => import('./pages/Dashboard');
const twoToThreeModule = () => import('./pages/TwoToThree');
const showcaseModule = () => import('./pages/Showcase');
const guidesModule = () => import('./pages/Guides');
const d3Module = () => import('./pages/D3Renderers');
const waffleModule = () => import('./pages/Waffle');
const forceGraphModule = () => import('./pages/ForceGraph');
const statChartsModule = () => import('./pages/StatCharts');
const browserSupportModule = () => import('./pages/BrowserSupport');

export interface RouteDef {
  path: string;
  title: string;
  group: string;
  badge?: string;
  /** Loads on first visit; `preload()` fetches the page's code early (e.g. on link hover). */
  component: LazyPage;
  /** Set when the page's demos need a GPU: why the D3 renderers cannot show them. */
  gpuOnly?: string;
  /** Renderers the page's demos work with, shown as "Supported by" under the lede (pages without demos have none). */
  support?: Support;
}

const NEEDS_3D = '3D charts are drawn with WebGPU or WebGL2 only.';

/** Works the same on all four renderers. */
const all = (...notes: string[]): Support => ({ levels: { webgpu: 'full', webgl2: 'full', 'd3-svg': 'full', 'd3-canvas': 'full' }, notes });
/** Works on all four, but part of the page needs a GPU. */
const d3Partial = (...notes: string[]): Support => ({ levels: { webgpu: 'full', webgl2: 'full', 'd3-svg': 'partial', 'd3-canvas': 'partial' }, notes });
/** Needs WebGPU or WebGL2. */
const GPU_ONLY: Support = { levels: { webgpu: 'full', webgl2: 'full', 'd3-svg': 'none', 'd3-canvas': 'none' } };
/** The note on pages whose motion is interpolated in shaders on the GPU. */
const CPU_MOTION = 'On the D3 renderers the same motion is interpolated on the CPU each frame, which stays smooth up to a few thousand moving marks.';

export const ROUTES: RouteDef[] = [
  { path: '/', title: 'Overview', group: 'Getting started', component: page(guidesModule, 'OverviewPage') },
  { path: '/quickstart', title: 'Quickstart', group: 'Getting started', component: page(guidesModule, 'QuickstartPage') },
  { path: '/architecture', title: 'Architecture', group: 'Getting started', component: page(guidesModule, 'ArchitecturePage') },
  { path: '/why-gpu', title: 'Choosing a renderer', group: 'Getting started', badge: 'New', component: page(whyGpuModule, 'WhyGpuPage') },
  { path: '/d3', title: 'D3 renderers (SVG & Canvas)', group: 'Getting started', badge: 'New', component: page(d3Module, 'D3RenderersPage') },
  { path: '/benchmark', title: 'Benchmark vs SVG / Canvas', group: 'Getting started', badge: 'Live', component: page(benchmarkModule, 'BenchmarkPage') },
  { path: '/guides/browser-support', title: 'Browser support & CSP', group: 'Getting started', badge: 'New', component: page(browserSupportModule, 'BrowserSupportPage') },
  { path: '/dashboard', title: 'Demo dashboard', group: 'Getting started', badge: 'New', support: d3Partial('The 3D bars card needs WebGPU or WebGL2; on D3 it shows a notice. Every other chart renders on all four.'), component: page(dashboardModule, 'DashboardPage') },
  { path: '/showcase', title: 'Showcase', group: 'Getting started', support: all('Density-map binning uses a WebGPU compute shader when the renderer is WebGPU; WebGL2 and the D3 renderers bin in a Web Worker.', 'D3 SVG draws one element per mark, so the larger workloads build a much bigger DOM than the GPU renderers.'), component: page(showcaseModule, 'ShowcasePage') },

  { path: '/charts/bars', title: 'Bars', group: 'Charts', support: all(), component: page(barsModule, 'default') },
  { path: '/charts/lines', title: 'Lines', group: 'Charts', support: all(), component: page(chartPagesModule, 'LinesPage') },
  { path: '/charts/areas', title: 'Areas', group: 'Charts', support: all(), component: page(chartPagesModule, 'AreasPage') },
  { path: '/charts/scatter', title: 'Scatter & bubble', group: 'Charts', support: all('With typed-array data the D3 renderers draw at most 20,000 evenly spaced points per series. Hover and tooltips still see every point.'), component: page(chartPagesModule, 'ScatterPage') },
  { path: '/charts/pie', title: 'Pie & donut', group: 'Charts', support: all(), component: page(chartPagesModule, 'PiePage') },
  { path: '/charts/sparkline-gauge', title: 'Sparklines & gauges', group: 'Charts', support: all(), component: page(chartPagesModule, 'SparkGaugePage') },
  { path: '/charts/combo', title: 'Combo & dual axes', group: 'Charts', support: all(), component: page(chartPagesModule, 'ComboPage') },

  { path: '/charts/heatmap', title: 'Heatmap', group: 'Charts', badge: 'New', support: all(), component: page(moreChartsModule, 'HeatmapPage') },
  { path: '/charts/candlestick', title: 'Candlestick', group: 'Charts', badge: 'New', support: all(), component: page(moreChartsModule, 'CandlestickPage') },
  { path: '/charts/gantt', title: 'Gantt & range bars', group: 'Charts', badge: 'New', support: all(), component: page(moreChartsModule, 'GanttPage') },
  { path: '/charts/waterfall', title: 'Waterfall', group: 'Charts', badge: 'New', support: all(), component: page(moreChartsModule, 'WaterfallPage') },
  { path: '/charts/boxplot', title: 'Boxplot', group: 'Charts', badge: 'New', support: all(), component: page(moreChartsModule, 'BoxplotPage') },
  { path: '/charts/histogram', title: 'Histogram', group: 'Charts', badge: 'New', support: all(), component: page(histogramModule, 'HistogramPage') },
  { path: '/charts/waffle', title: 'Waffle', group: 'Charts', badge: 'New', support: all(CPU_MOTION), component: page(waffleModule, 'WafflePage') },
  { path: '/charts/force-graph', title: 'Force-directed graph', group: 'Charts', badge: 'New', support: all(CPU_MOTION), component: page(forceGraphModule, 'ForceGraphPage') },
  { path: '/charts/violin-ridgeline', title: 'Violin & ridgeline', group: 'Charts', badge: 'New', support: all(), component: page(statChartsModule, 'DistributionsPage') },
  { path: '/charts/hexbin-contour', title: 'Hexbin & contour', group: 'Charts', badge: 'New', support: all(), component: page(statChartsModule, 'DensityPage') },
  { path: '/charts/calendar', title: 'Calendar heatmap', group: 'Charts', badge: 'New', support: all(), component: page(statChartsModule, 'CalendarPage') },
  { path: '/charts/parallel-coordinates', title: 'Parallel coordinates', group: 'Charts', badge: 'New', support: all(), component: page(statChartsModule, 'ParallelPage') },
  { path: '/charts/marimekko', title: 'Marimekko', group: 'Charts', badge: 'New', support: all(), component: page(statChartsModule, 'MarimekkoPage') },
  { path: '/charts/lollipop-dumbbell-slope', title: 'Lollipop, dumbbell & slope', group: 'Charts', badge: 'New', support: all(), component: page(statChartsModule, 'ComparisonsPage') },
  { path: '/charts/funnel', title: 'Funnel & pyramid', group: 'Hierarchy & flow', support: all(), component: page(moreChartsModule, 'FunnelPage') },
  { path: '/charts/treemap', title: 'Treemap', group: 'Hierarchy & flow', support: all(), component: page(moreChartsModule, 'TreemapPage') },
  { path: '/charts/sunburst', title: 'Sunburst', group: 'Hierarchy & flow', support: all(), component: page(moreChartsModule, 'SunburstPage') },
  { path: '/charts/sankey', title: 'Sankey', group: 'Hierarchy & flow', support: all(), component: page(moreChartsModule, 'SankeyPage') },
  { path: '/charts/chord', title: 'Chord', group: 'Hierarchy & flow', support: all(), component: page(moreChartsModule, 'ChordPage') },
  { path: '/charts/venn-bullet', title: 'Venn & bullet', group: 'Hierarchy & flow', support: all(), component: page(moreChartsModule, 'VennBulletPage') },
  { path: '/charts/radar', title: 'Radar', group: 'Radial & geo', support: all(), component: page(moreChartsModule, 'RadarPage') },
  { path: '/charts/radial-bars', title: 'Radial bars', group: 'Radial & geo', support: all(), component: page(moreChartsModule, 'RadialBarPage') },
  { path: '/charts/radial-lines', title: 'Radial lines', group: 'Radial & geo', badge: 'New', support: all(), component: page(compositionModule, 'RadialLinePage') },
  { path: '/charts/map', title: 'Maps', group: 'Radial & geo', badge: 'New', support: all(), component: page(moreChartsModule, 'MapPage') },
  { path: '/3d/bars', title: '3D bars', group: '3D', badge: '3D', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDModule, 'Bar3DPage') },
  { path: '/3d/scatter', title: '3D scatter', group: '3D', badge: '3D', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDModule, 'Scatter3DPage') },
  { path: '/3d/surface', title: '3D surface', group: '3D', badge: '3D', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDModule, 'Surface3DPage') },
  { path: '/3d/shaped-bars', title: '3D shaped & stacked bars', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'ShapedBars3DPage') },
  { path: '/3d/pie', title: '3D pie & donut', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'Pie3DPage') },
  { path: '/3d/ribbons', title: '3D ribbons & ridgelines', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'Ribbon3DPage') },
  { path: '/3d/globe', title: '3D globe', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'Globe3DPage') },
  { path: '/3d/network', title: '3D network graph', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'Network3DPage') },
  { path: '/3d/vector-field', title: '3D vector field', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'VectorField3DPage') },
  { path: '/3d/histogram', title: '3D histogram', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'Histogram3DPage') },
  { path: '/3d/funnel', title: '3D funnel', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'Funnel3DPage') },
  { path: '/3d/treemap', title: '3D treemap', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'Treemap3DPage') },
  { path: '/3d/map', title: '3D prism map', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'Map3DPage') },
  { path: '/3d/trajectory', title: '3D trajectories', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'Trajectory3DPage') },
  { path: '/3d/contours', title: '3D surface contours', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(threeDMoreModule, 'ContourSurface3DPage') },

  { path: '/features/axes', title: 'Axes', group: 'Features', support: all(), component: page(featuresModule, 'AxesPage') },
  { path: '/features/legend-tooltip', title: 'Legend & tooltip', group: 'Features', support: all(), component: page(featuresModule, 'LegendTooltipPage') },
  { path: '/features/interaction', title: 'Highlighting & zoom', group: 'Features', support: all(), component: page(featuresModule, 'InteractionPage') },
  { path: '/features/zoom-marquee', title: 'Zoom, marquee & crosshair', group: 'Features', badge: 'New', support: all(), component: page(moreChartsModule, 'ZoomMarqueePage') },
  { path: '/features/marquee', title: 'Marquee zoom & selection', group: 'Features', badge: 'New', support: all(), component: page(marqueeModule, 'MarqueePage') },
  { path: '/features/linked-charts', title: 'Linked charts', group: 'Features', badge: 'New', support: all(), component: page(linkedChartsModule, 'LinkedChartsPage') },
  { path: '/features/annotations', title: 'Annotations', group: 'Features', badge: 'New', support: all(), component: page(moreChartsModule, 'AnnotationsPage') },
  { path: '/features/point-annotations', title: 'Point annotations', group: 'Features', badge: 'New', support: all(), component: page(compositionModule, 'PointAnnotationsPage') },
  { path: '/features/axis-extras', title: 'Grouped axes & thumbnails', group: 'Features', badge: 'New', support: all(), component: page(compositionModule, 'AxisExtrasPage') },
  { path: '/features/small-multiples', title: 'Small multiples', group: 'Features', badge: 'New', support: all(), component: page(compositionModule, 'TrellisPage') },
  { path: '/features/toolbar', title: 'Toolbar & data export', group: 'Features', badge: 'New', support: all(), component: page(compositionModule, 'ToolbarPage') },
  { path: '/features/composition', title: 'Hooks & slots', group: 'Features', badge: 'New', support: all(), component: page(compositionModule, 'CompositionPage') },
  { path: '/features/morph', title: 'Chart-type morphing', group: 'Features', support: all(CPU_MOTION), component: page(advancedModule, 'MorphPage') },
  { path: '/features/2d-to-3d', title: '2D → 3D', group: 'Features', badge: '3D', gpuOnly: NEEDS_3D, support: GPU_ONLY, component: page(twoToThreeModule, 'TwoToThreePage') },
  { path: '/features/svg-export', title: 'SVG export & SSR', group: 'Features', badge: 'New', support: all(), component: page(advancedModule, 'VectorExportPage') },
  { path: '/features/gpu-compute', title: 'GPU compute & workers', group: 'Features', badge: 'GPU', support: { levels: { webgpu: 'full', webgl2: 'partial', 'd3-svg': 'partial', 'd3-canvas': 'partial' }, notes: ['Compute shaders need WebGPU. On WebGL2 and the D3 renderers the same decimation runs in a Web Worker or on the main thread.', 'GPU picking is part of 3D, which needs WebGPU or WebGL2.'] }, component: page(advancedModule, 'GpuComputePage') },
  { path: '/features/worker-rendering', title: 'Worker rendering', group: 'Features', badge: 'New', gpuOnly: 'Worker rendering draws with WebGPU or WebGL2 on an OffscreenCanvas inside a Web Worker.', support: GPU_ONLY, component: page(compositionModule, 'WorkerRenderingPage') },
  { path: '/features/hydration', title: 'SSR & hydration', group: 'Features', badge: 'New', support: all(), component: page(compositionModule, 'HydrationPage') },
  { path: '/features/animation', title: 'Animation', group: 'Features', support: all(CPU_MOTION), component: page(featuresModule, 'AnimationPage') },
  { path: '/features/loading', title: 'Loading → chart', group: 'Features', badge: 'New', support: all(CPU_MOTION), component: page(loadingModule, 'LoadingPage') },
  { path: '/features/styling', title: 'Styling & theming', group: 'Features', support: all(), component: page(featuresModule, 'StylingPage') },
  { path: '/features/localization', title: 'Formatting & locales', group: 'Features', support: all(), component: page(featuresModule, 'LocalizationPage') },
  { path: '/features/accessibility', title: 'Accessibility', group: 'Features', support: d3Partial('The 3D charts need WebGPU or WebGL2: on D3 they show a notice, but their description and data table stay available. 2D charts have the same keyboard, screen-reader and data-table support on all four renderers.'), component: page(accessibilityModule, 'AccessibilityPage') },
  { path: '/features/export', title: 'Export', group: 'Features', support: all(), component: page(featuresModule, 'ExportPage') },
  { path: '/features/performance', title: 'Performance', group: 'Features', badge: 'New', support: all('The device, context and upload figures describe WebGPU and WebGL2. The D3 renderers create no GPU context, redraw on the same on-demand frame loop, and D3 SVG adds one DOM element per mark.'), component: page(featuresModule, 'PerformancePage') },

  { path: '/api/children', title: 'Children API', group: 'APIs', support: all(), component: page(featuresModule, 'ChildrenApiPage') },
  { path: '/api/reference', title: 'API reference', group: 'APIs', component: page(guidesModule, 'ApiReferencePage') },
  { path: '/api/generated', title: 'Generated API', group: 'APIs', badge: 'New', component: page(advancedModule, 'GeneratedApiPage') },
  { path: '/dev/self-test', title: 'Rendering self-test', group: 'APIs', support: all(), component: page(advancedModule, 'SelfTestPage') },
  { path: '/migration', title: 'Migration guide', group: 'APIs', component: page(guidesModule, 'MigrationPage') },
];
