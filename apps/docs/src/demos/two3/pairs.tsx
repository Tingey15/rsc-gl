import type { ReactNode } from 'react';
import { geoEqualEarth, geoPath, type GeoPermissibleObjects } from 'd3';
import { feature } from 'topojson-client';
import world from 'world-atlas/countries-110m.json';
import { BarChart, binValues2D, HeatmapChart, Histogram2DChart, LineChart, MapChart, ScatterChart } from '@rsc-gl/react';
import { Bar3DChart, Histogram3DChart, Map3DChart, Ribbon3DChart, Scatter3DChart, Surface3DChart } from '@rsc-gl/3d/react';
import { flatPose, plotRectOf2D, type CameraOptions, type Match2DOptions, type Rect2D } from '@rsc-gl/3d';
import type { Chart } from '@rsc-gl/core';
import { rng } from '../data';

type Scheme = 'light' | 'dark';

export interface Pair {
  id: string;
  label: string;
  /** One sentence about what the third dimension shows. */
  note: string;
  /** An optional numeric setting shared by both views (e.g. the bin count). */
  option?: { label: string; values: number[]; initial: number };
  chart2d: (scheme: Scheme, option?: number) => ReactNode;
  chart3d: (scheme: Scheme, camera: CameraOptions, rect: Rect2D, option?: number) => ReactNode;
  /** The 3D view the morph ends in. */
  pose: CameraOptions;
  match?: Match2DOptions | ((option?: number) => Match2DOptions);
  flatPose?: (chart: Chart, host: HTMLElement) => CameraOptions | null;
}

export const HEIGHT = 380;
const BLUE = '#4f7cff';
/** 3D charts start fully drawn: the flat pose must already match the 2D picture. */
const still = { animation: false, height: HEIGHT } as const;

/* ---------------------------------------------------------------- histogram */

// 20,000 samples from two correlated clusters (the same data as the 3D histogram demo).
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
const r1 = rng(4);
const people = Array.from({ length: 20000 }, (_, i) => {
  const a = gauss(r1);
  const b = gauss(r1);
  return i % 3 ? { x: 40 + a * 9, z: 60 + (a * 0.6 + b * 0.8) * 8 } : { x: 70 + a * 6, z: 30 + b * 6 };
});
const ages = people.map((p) => p.x);
const incomes = people.map((p) => p.z);
/** Both views use the same bin edges. */
const binsOf = (n: number) => binValues2D(ages, incomes, { bins: n });

/* ---------------------------------------------------------------- bars */

const quarters = ['Q1 24', 'Q2 24', 'Q3 24', 'Q4 24', 'Q1 25', 'Q2 25', 'Q3 25', 'Q4 25'];
const revenue = [42, 48, 45, 61, 58, 66, 71, 84];

/* ---------------------------------------------------------------- scatter */

const r3 = rng(5);
const groups = [
  { label: 'Cluster A', c: [30, 40, 20] },
  { label: 'Cluster B', c: [65, 70, 60] },
  { label: 'Cluster C', c: [70, 30, 80] },
].map((g) => ({
  label: g.label,
  data: Array.from({ length: 70 }, () => ({ x: g.c[0] + 9 * gauss(r3), y: g.c[1] + 9 * gauss(r3), z: g.c[2] + 9 * gauss(r3) })),
}));

/* ---------------------------------------------------------------- lines */

const hours = Array.from({ length: 49 }, (_, i) => i / 2);
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const load = (d: number, h: number) => Math.round(30 + 45 * Math.exp(-((h - 9 - d * 0.4) ** 2) / 7) + 30 * Math.exp(-((h - 18) ** 2) / 5) + d * 4);
const loadSeries = days.map((d, di) => ({ label: d, data: hours.map((h) => load(di, h)) }));

/* ---------------------------------------------------------------- heatmap */

const NX = 48;
const NZ = 28;
const field = (i: number, j: number) => {
  const x = (i / (NX - 1)) * 6 - 3;
  const z = (j / (NZ - 1)) * 4 - 2;
  return (
    Math.round((Math.exp(-((x - 1) ** 2 + (z - 0.5) ** 2)) * 1.4 + Math.exp(-((x + 1.4) ** 2 + (z + 0.6) ** 2) / 1.6) + 0.15 * Math.sin(x * 2)) * 100) / 100
  );
};
const colsX = Array.from({ length: NX }, (_, i) => i);
const rowsZ = Array.from({ length: NZ }, (_, j) => j);
const cells = rowsZ.flatMap((j) => colsX.map((i) => ({ x: String(i), y: String(j), v: field(i, j) })));

/* ---------------------------------------------------------------- map */

type Fc = { type: 'FeatureCollection'; features: { id: string; properties: { name: string }; geometry: never }[] };
const all = feature(world as never, (world as unknown as { objects: { countries: never } }).objects.countries) as unknown as Fc;
const countries: Fc = { type: 'FeatureCollection', features: all.features.filter((f) => f.properties.name !== 'Antarctica') };
// Sample metric (not real data), derived from each name so the demo is deterministic.
const sample = (name: string) => {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 1000;
  return 10 + (h % 90);
};
const regions = countries.features.map((f) => ({ id: String(f.id), name: f.properties.name, value: sample(f.properties.name) }));
const mapValues = Object.fromEntries(regions.map((r) => [r.name, r.value]));
// Width / height of the projected countries: both charts fit them, centered, into their own box.
const [[bx0, by0], [bx1, by1]] = geoPath(geoEqualEarth().fitSize([1000, 1000], countries as unknown as GeoPermissibleObjects)).bounds(
  countries as unknown as GeoPermissibleObjects,
);
const mapAspect = (bx1 - bx0) / (by1 - by0);

/** The 2D map fits the countries into its plot area (4 px inset); the 3D map fits them into its [-1, 1]² floor. */
function mapFlatPose(chart: Chart, host: HTMLElement): CameraOptions | null {
  const plot = plotRectOf2D(chart, host);
  if (!plot) return null;
  const w = plot.width - 8;
  const h = plot.height - 8;
  // Pixels per world unit: the content is 2 world units across its longer side.
  const pxWide = mapAspect >= w / h ? w : h * mapAspect;
  const s = pxWide / (mapAspect >= 1 ? 2 : 2 * mapAspect);
  const cx = plot.x + plot.width / 2;
  const cy = plot.y + plot.height / 2;
  return flatPose({ x: cx - s, y: cy - s, width: 2 * s, height: 2 * s }, { axis: 'y' });
}

/* ---------------------------------------------------------------- pairs */

const tilt = (azimuth: number, elevation: number, distance?: number): CameraOptions => ({ azimuth, elevation, distance });

export const PAIRS: Pair[] = [
  {
    id: 'histogram',
    label: 'Histogram',
    note: 'Seen from above, a 2D histogram is a grid of colored cells; tilting it raises every cell to its count.',
    option: { label: 'bins', values: [10, 18, 28], initial: 18 },
    chart2d: (scheme, bins = 18) => {
      const b = binsOf(bins);
      return (
        <Histogram2DChart
          height={HEIGHT}
          colorScheme={scheme}
          hideLegend
          xAxis={[{ label: 'Age' }]}
          yAxis={[{ label: 'Income (k)' }]}
          series={[{ x: ages, y: incomes, binsX: Array.from(b.xEdges), binsY: Array.from(b.yEdges), colorScheme: 'viridis', label: 'Count' }]}
        />
      );
    },
    chart3d: (scheme, camera, rect, bins = 18) => {
      const b = binsOf(bins);
      // Same 1 px gap as the 2D cells.
      const cellPx = Math.min(rect.width / (b.xEdges.length - 1), rect.height / (b.yEdges.length - 1));
      return (
        <Histogram3DChart
          {...still}
          colorScheme={scheme}
          camera={camera}
          points={people}
          edges={{ x: b.xEdges, z: b.yEdges }}
          // Seen from above, high incomes sit at the top, as on the 2D y axis.
          reverseZ
          sequentialScheme="viridis"
          colorRange={[0, 1]}
          barSize={Math.max(0.5, 1 - 1 / cellPx)}
          xAxis={{ label: 'Age' }}
          zAxis={{ label: 'Income (k)' }}
          yAxis={{ label: 'Count' }}
        />
      );
    },
    // The 3D histogram demo's default camera.
    pose: tilt(35, 24),
    match: (bins = 18) => {
      const b = binsOf(bins);
      return { axis: 'y', x: [b.xEdges[0], b.xEdges[b.xEdges.length - 1]], y: [b.yEdges[0], b.yEdges[b.yEdges.length - 1]] };
    },
  },
  {
    id: 'bars',
    label: 'Bars',
    note: 'Flat bars grow into columns as the camera swings round.',
    chart2d: (scheme) => (
      <BarChart
        height={HEIGHT}
        colorScheme={scheme}
        hideLegend
        xAxis={[{ data: quarters }]}
        yAxis={[{ label: 'Revenue ($k)', min: 0, max: 100 }]}
        series={[{ data: revenue, label: 'Revenue', color: BLUE, borderRadius: 0 }]}
      />
    ),
    chart3d: (scheme, camera) => (
      <Bar3DChart
        {...still}
        colorScheme={scheme}
        camera={camera}
        x={quarters}
        z={['Revenue']}
        values={[revenue]}
        colors={[BLUE]}
        barSize={0.8}
        barDepth={0.12}
        yAxis={{ label: 'Revenue ($k)', min: 0, max: 100 }}
      />
    ),
    pose: tilt(34, 22, 3.2),
  },
  {
    id: 'scatter',
    label: 'Scatter',
    note: 'A third field, hidden in 2D, pulls the points apart in depth.',
    chart2d: (scheme) => (
      <ScatterChart
        height={HEIGHT}
        colorScheme={scheme}
        hideLegend
        xAxis={[{ label: 'x', min: 0, max: 100 }]}
        yAxis={[{ label: 'y', min: 0, max: 100 }]}
        series={groups.map((g) => ({ label: g.label, data: g.data, markerSize: 9 }))}
      />
    ),
    chart3d: (scheme, camera) => (
      <Scatter3DChart
        {...still}
        colorScheme={scheme}
        camera={camera}
        series={groups.map((g) => ({ label: g.label, data: g.data, size: 10 }))}
        xAxis={{ label: 'x', min: 0, max: 100 }}
        yAxis={{ label: 'y', min: 0, max: 100 }}
        zAxis={{ label: 'z', min: 0, max: 100 }}
      />
    ),
    pose: tilt(38, 20),
  },
  {
    id: 'lines',
    label: 'Lines',
    note: 'Each line moves to its own row and opens into a ribbon.',
    chart2d: (scheme) => (
      <LineChart
        height={HEIGHT}
        colorScheme={scheme}
        hideLegend
        xAxis={[{ data: hours, scaleType: 'linear', label: 'Hour', min: 0, max: 24 }]}
        yAxis={[{ label: 'Load (MW)', min: 0, max: 120 }]}
        // Straight 1 px segments, like the edges of the 3D ribbons.
        series={loadSeries.map((s) => ({ ...s, lineWidth: 1, curve: 'linear' as const }))}
      />
    ),
    chart3d: (scheme, camera) => (
      <Ribbon3DChart
        {...still}
        colorScheme={scheme}
        camera={camera}
        x={hours}
        series={loadSeries}
        edgeShade={1}
        xAxis={{ label: 'Hour' }}
        yAxis={{ label: 'Load (MW)', min: 0, max: 120 }}
      />
    ),
    pose: tilt(28, 26),
    match: { x: [0, 24], y: [0, 120] },
  },
  {
    id: 'heatmap',
    label: 'Heatmap',
    note: 'Seen from above, a surface is a heatmap; tilting it turns color into height.',
    chart2d: (scheme) => (
      <HeatmapChart
        height={HEIGHT}
        colorScheme={scheme}
        hideLegend
        // Touching cells (no band gaps); every 8th label.
        xAxis={[{ data: colsX.map(String), categoryGapRatio: 0, categoryOuterGapRatio: 0, tickValues: colsX.filter((i) => i % 8 === 0).map(String) }]}
        yAxis={[{ data: rowsZ.map(String), categoryGapRatio: 0, categoryOuterGapRatio: 0, tickValues: rowsZ.filter((j) => j % 6 === 0).map(String) }]}
        series={[{ data: cells, xField: 'x', yField: 'y', valueField: 'v', colorScheme: 'viridis', cellGap: 0, borderRadius: 0, label: 'Value' }]}
      />
    ),
    chart3d: (scheme, camera) => (
      <Surface3DChart
        {...still}
        colorScheme={scheme}
        camera={camera}
        xs={colsX}
        zs={rowsZ}
        values={rowsZ.map((j) => colsX.map((i) => field(i, j)))}
        sequentialScheme="viridis"
        yAxis={{ label: 'Value' }}
      />
    ),
    pose: tilt(30, 34),
    match: { axis: 'y', band: 'centers' },
  },
  {
    id: 'map',
    label: 'Map',
    note: 'A choropleth seen from above; values rise into prisms.',
    chart2d: (scheme) => (
      <MapChart
        height={HEIGHT}
        colorScheme={scheme}
        hideLegend
        series={[{ geoJson: countries, regions, projection: 'equalEarth', colorScheme: 'viridis', label: 'Index' }]}
      />
    ),
    chart3d: (scheme, camera) => (
      <Map3DChart
        {...still}
        colorScheme={scheme}
        camera={camera}
        features={countries as never}
        values={mapValues}
        sequentialScheme="viridis"
        colorRange={[0, 1]}
        valueFormatter={(v) => `${v} (sample)`}
      />
    ),
    pose: tilt(0, 50, 2.3),
    flatPose: mapFlatPose,
  },
];
