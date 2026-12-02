import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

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
const benchmarkModule = () => import('./pages/Benchmark');
const dashboardModule = () => import('./pages/Dashboard');
const twoToThreeModule = () => import('./pages/TwoToThree');
const showcaseModule = () => import('./pages/Showcase');
const guidesModule = () => import('./pages/Guides');
const d3Module = () => import('./pages/D3Renderers');

export interface RouteDef {
  path: string;
  title: string;
  group: string;
  badge?: string;
  /** Loads on first visit; `preload()` fetches the page's code early (e.g. on link hover). */
  component: LazyPage;
  /** Set when the page's demos need a GPU: why the D3 renderers cannot show them. */
  gpuOnly?: string;
}

const NEEDS_3D = '3D charts are drawn with WebGPU or WebGL2 only.';

export const ROUTES: RouteDef[] = [
  { path: '/', title: 'Overview', group: 'Getting started', component: page(guidesModule, 'OverviewPage') },
  { path: '/quickstart', title: 'Quickstart', group: 'Getting started', component: page(guidesModule, 'QuickstartPage') },
  { path: '/architecture', title: 'Architecture', group: 'Getting started', component: page(guidesModule, 'ArchitecturePage') },
  { path: '/why-gpu', title: 'Why WebGPU + WebGL2', group: 'Getting started', badge: 'New', component: page(whyGpuModule, 'WhyGpuPage') },
  { path: '/d3', title: 'D3 renderers (SVG & Canvas)', group: 'Getting started', badge: 'New', component: page(d3Module, 'D3RenderersPage') },
  { path: '/benchmark', title: 'Benchmark vs SVG / Canvas', group: 'Getting started', badge: 'Live', component: page(benchmarkModule, 'BenchmarkPage') },
  { path: '/dashboard', title: 'Demo dashboard', group: 'Getting started', badge: 'New', component: page(dashboardModule, 'DashboardPage') },
  { path: '/showcase', title: 'Showcase', group: 'Getting started', badge: 'GPU', component: page(showcaseModule, 'ShowcasePage') },

  { path: '/charts/bars', title: 'Bars', group: 'Charts', component: page(barsModule, 'default') },
  { path: '/charts/lines', title: 'Lines', group: 'Charts', component: page(chartPagesModule, 'LinesPage') },
  { path: '/charts/areas', title: 'Areas', group: 'Charts', component: page(chartPagesModule, 'AreasPage') },
  { path: '/charts/scatter', title: 'Scatter & bubble', group: 'Charts', component: page(chartPagesModule, 'ScatterPage') },
  { path: '/charts/pie', title: 'Pie & donut', group: 'Charts', component: page(chartPagesModule, 'PiePage') },
  { path: '/charts/sparkline-gauge', title: 'Sparklines & gauges', group: 'Charts', component: page(chartPagesModule, 'SparkGaugePage') },
  { path: '/charts/combo', title: 'Combo & dual axes', group: 'Charts', component: page(chartPagesModule, 'ComboPage') },

  { path: '/charts/heatmap', title: 'Heatmap', group: 'Charts', badge: 'New', component: page(moreChartsModule, 'HeatmapPage') },
  { path: '/charts/candlestick', title: 'Candlestick', group: 'Charts', badge: 'New', component: page(moreChartsModule, 'CandlestickPage') },
  { path: '/charts/gantt', title: 'Gantt & range bars', group: 'Charts', badge: 'New', component: page(moreChartsModule, 'GanttPage') },
  { path: '/charts/waterfall', title: 'Waterfall', group: 'Charts', badge: 'New', component: page(moreChartsModule, 'WaterfallPage') },
  { path: '/charts/boxplot', title: 'Boxplot', group: 'Charts', badge: 'New', component: page(moreChartsModule, 'BoxplotPage') },
  { path: '/charts/histogram', title: 'Histogram', group: 'Charts', badge: 'New', component: page(histogramModule, 'HistogramPage') },
  { path: '/charts/funnel', title: 'Funnel & pyramid', group: 'Hierarchy & flow', component: page(moreChartsModule, 'FunnelPage') },
  { path: '/charts/treemap', title: 'Treemap', group: 'Hierarchy & flow', component: page(moreChartsModule, 'TreemapPage') },
  { path: '/charts/sunburst', title: 'Sunburst', group: 'Hierarchy & flow', component: page(moreChartsModule, 'SunburstPage') },
  { path: '/charts/sankey', title: 'Sankey', group: 'Hierarchy & flow', component: page(moreChartsModule, 'SankeyPage') },
  { path: '/charts/chord', title: 'Chord', group: 'Hierarchy & flow', component: page(moreChartsModule, 'ChordPage') },
  { path: '/charts/venn-bullet', title: 'Venn & bullet', group: 'Hierarchy & flow', component: page(moreChartsModule, 'VennBulletPage') },
  { path: '/charts/radar', title: 'Radar', group: 'Radial & geo', component: page(moreChartsModule, 'RadarPage') },
  { path: '/charts/radial-bars', title: 'Radial bars', group: 'Radial & geo', component: page(moreChartsModule, 'RadialBarPage') },
  { path: '/charts/radial-lines', title: 'Radial lines', group: 'Radial & geo', badge: 'New', component: page(compositionModule, 'RadialLinePage') },
  { path: '/charts/map', title: 'Maps', group: 'Radial & geo', badge: 'New', component: page(moreChartsModule, 'MapPage') },
  { path: '/3d/bars', title: '3D bars', group: '3D', badge: '3D', gpuOnly: NEEDS_3D, component: page(threeDModule, 'Bar3DPage') },
  { path: '/3d/scatter', title: '3D scatter', group: '3D', badge: '3D', gpuOnly: NEEDS_3D, component: page(threeDModule, 'Scatter3DPage') },
  { path: '/3d/surface', title: '3D surface', group: '3D', badge: '3D', gpuOnly: NEEDS_3D, component: page(threeDModule, 'Surface3DPage') },
  { path: '/3d/shaped-bars', title: '3D shaped & stacked bars', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'ShapedBars3DPage') },
  { path: '/3d/pie', title: '3D pie & donut', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'Pie3DPage') },
  { path: '/3d/ribbons', title: '3D ribbons & ridgelines', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'Ribbon3DPage') },
  { path: '/3d/globe', title: '3D globe', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'Globe3DPage') },
  { path: '/3d/network', title: '3D network graph', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'Network3DPage') },
  { path: '/3d/vector-field', title: '3D vector field', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'VectorField3DPage') },
  { path: '/3d/histogram', title: '3D histogram', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'Histogram3DPage') },
  { path: '/3d/funnel', title: '3D funnel', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'Funnel3DPage') },
  { path: '/3d/treemap', title: '3D treemap', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'Treemap3DPage') },
  { path: '/3d/map', title: '3D prism map', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'Map3DPage') },
  { path: '/3d/trajectory', title: '3D trajectories', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'Trajectory3DPage') },
  { path: '/3d/contours', title: '3D surface contours', group: '3D', badge: 'New', gpuOnly: NEEDS_3D, component: page(threeDMoreModule, 'ContourSurface3DPage') },

  { path: '/features/axes', title: 'Axes', group: 'Features', component: page(featuresModule, 'AxesPage') },
  { path: '/features/legend-tooltip', title: 'Legend & tooltip', group: 'Features', component: page(featuresModule, 'LegendTooltipPage') },
  { path: '/features/interaction', title: 'Highlighting & zoom', group: 'Features', component: page(featuresModule, 'InteractionPage') },
  { path: '/features/zoom-marquee', title: 'Zoom, marquee & crosshair', group: 'Features', badge: 'New', component: page(moreChartsModule, 'ZoomMarqueePage') },
  { path: '/features/marquee', title: 'Marquee zoom & selection', group: 'Features', badge: 'New', component: page(marqueeModule, 'MarqueePage') },
  { path: '/features/annotations', title: 'Annotations', group: 'Features', badge: 'New', component: page(moreChartsModule, 'AnnotationsPage') },
  { path: '/features/point-annotations', title: 'Point annotations', group: 'Features', badge: 'New', component: page(compositionModule, 'PointAnnotationsPage') },
  { path: '/features/axis-extras', title: 'Grouped axes & thumbnails', group: 'Features', badge: 'New', component: page(compositionModule, 'AxisExtrasPage') },
  { path: '/features/small-multiples', title: 'Small multiples', group: 'Features', badge: 'New', component: page(compositionModule, 'TrellisPage') },
  { path: '/features/toolbar', title: 'Toolbar & data export', group: 'Features', badge: 'New', component: page(compositionModule, 'ToolbarPage') },
  { path: '/features/composition', title: 'Hooks & slots', group: 'Features', badge: 'New', component: page(compositionModule, 'CompositionPage') },
  { path: '/features/morph', title: 'Chart-type morphing', group: 'Features', badge: 'GPU', component: page(advancedModule, 'MorphPage') },
  { path: '/features/2d-to-3d', title: '2D → 3D', group: 'Features', badge: '3D', gpuOnly: NEEDS_3D, component: page(twoToThreeModule, 'TwoToThreePage') },
  { path: '/features/svg-export', title: 'SVG export & SSR', group: 'Features', badge: 'New', component: page(advancedModule, 'VectorExportPage') },
  { path: '/features/gpu-compute', title: 'GPU compute & workers', group: 'Features', badge: 'GPU', component: page(advancedModule, 'GpuComputePage') },
  { path: '/features/worker-rendering', title: 'Worker rendering', group: 'Features', badge: 'New', gpuOnly: 'Worker rendering draws with WebGPU or WebGL2 on an OffscreenCanvas inside a Web Worker.', component: page(compositionModule, 'WorkerRenderingPage') },
  { path: '/features/hydration', title: 'SSR & hydration', group: 'Features', badge: 'New', component: page(compositionModule, 'HydrationPage') },
  { path: '/features/animation', title: 'Animation', group: 'Features', badge: 'GPU', component: page(featuresModule, 'AnimationPage') },
  { path: '/features/loading', title: 'Loading → chart', group: 'Features', badge: 'New', component: page(loadingModule, 'LoadingPage') },
  { path: '/features/styling', title: 'Styling & theming', group: 'Features', component: page(featuresModule, 'StylingPage') },
  { path: '/features/localization', title: 'Formatting & locales', group: 'Features', component: page(featuresModule, 'LocalizationPage') },
  { path: '/features/accessibility', title: 'Accessibility', group: 'Features', component: page(accessibilityModule, 'AccessibilityPage') },
  { path: '/features/export', title: 'Export', group: 'Features', component: page(featuresModule, 'ExportPage') },
  { path: '/features/performance', title: 'Performance', group: 'Features', badge: 'New', component: page(featuresModule, 'PerformancePage') },

  { path: '/api/children', title: 'Children API', group: 'APIs', component: page(featuresModule, 'ChildrenApiPage') },
  { path: '/api/reference', title: 'API reference', group: 'APIs', component: page(guidesModule, 'ApiReferencePage') },
  { path: '/api/generated', title: 'Generated API', group: 'APIs', badge: 'New', component: page(advancedModule, 'GeneratedApiPage') },
  { path: '/dev/self-test', title: 'Rendering self-test', group: 'APIs', component: page(advancedModule, 'SelfTestPage') },
  { path: '/migration', title: 'Migration guide', group: 'APIs', component: page(guidesModule, 'MigrationPage') },
];
