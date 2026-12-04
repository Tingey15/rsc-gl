import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Chart, prefersReducedMotion } from '@rsc-gl/core';
import { Chart3D, match2D, type CameraOptions, type Match2DOptions, type Rect2D } from '@rsc-gl/3d';

/** Cross-fade between the identical-looking 2D and flat 3D canvases (ms). */
const FADE = 150;
/** Depth, camera and fov animation (ms). */
const TILT = 1200;

export interface MorphProps {
  height: number;
  /** The 2D chart. */
  chart2d: ReactNode;
  /** The 3D chart for a camera; `rect` is where its plot box sits in the flat pose. */
  chart3d: (camera: CameraOptions, rect: Rect2D) => ReactNode;
  /** The 3D view to animate into. */
  pose: CameraOptions;
  /** How the 3D plot box lines up with the 2D axes. */
  match?: Match2DOptions;
  /** A custom flat pose (charts without axes, such as maps). */
  flatPose?: (chart: Chart, host: HTMLElement) => CameraOptions | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// The next animation frame, or a timeout where frames are paused (background tabs).
const nextFrame = () =>
  new Promise<void>((r) => {
    const t = setTimeout(r, 50);
    requestAnimationFrame(() => {
      clearTimeout(t);
      r();
    });
  });

/**
 * One box holding a 2D chart and its 3D counterpart. "View in 3D" mounts the 3D chart in a flat
 * pose that matches the 2D chart, cross-fades, then animates depth, camera and fov into 3D.
 */
export function Morph({ height, chart2d, chart3d, pose, match, flatPose }: MorphProps) {
  const box = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const run = useRef(0);
  const [view, setView] = useState<{ camera: CameraOptions; rect: Rect2D } | null>(null);
  const [show3d, setShow3d] = useState(false);
  const [hide2d, setHide2d] = useState(false);
  const [is3d, setIs3d] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => void run.current++, []);

  const flat = (): CameraOptions | null => {
    const host = box.current;
    const chart = host ? Chart.fromElement(host.querySelector('.rgl-plot')) : undefined;
    if (!host || !chart) return null;
    return flatPose ? flatPose(chart, host) : match2D(chart, host, match);
  };

  const chart3dReady = async (): Promise<void> => {
    for (let i = 0; i < 120; i++) {
      const c = Chart3D.fromElement(layer.current?.querySelector('canvas') ?? null);
      if (c) return void (await Promise.race([c.ready(), sleep(3000)]));
      await nextFrame();
    }
  };

  const toggle = async () => {
    const id = ++run.current;
    const live = () => id === run.current;
    const cam = flat();
    const rect = cam?.frame2d ?? { x: 0, y: 0, width: 1, height: 1 };
    const instant = !cam || prefersReducedMotion();
    setBusy(!instant);
    if (!is3d) {
      setIs3d(true);
      if (instant) {
        setView({ camera: pose, rect });
        setShow3d(true);
        setHide2d(true);
        return;
      }
      // 1. Mount the 3D chart in the flat pose, invisible, and wait for its first frame.
      setView({ camera: cam, rect });
      await chart3dReady();
      if (!live()) return;
      // 2. Fade it in over the 2D chart: both show the same picture.
      await nextFrame();
      setShow3d(true);
      await sleep(FADE);
      if (!live()) return;
      // 3. Fade the 2D axes out while depth extrudes and the camera tilts into perspective.
      setHide2d(true);
      setView({ camera: { ...pose, transition: { duration: TILT, easing: 'cubicInOut' } }, rect });
      await sleep(TILT);
    } else {
      setIs3d(false);
      if (instant) {
        setShow3d(false);
        setHide2d(false);
        setView(null);
        return;
      }
      // Reverse: back to the flat pose, show the 2D chart underneath, fade the 3D chart out.
      setView({ camera: { ...cam, transition: { duration: TILT, easing: 'cubicInOut' } }, rect });
      await sleep(TILT);
      if (!live()) return;
      setHide2d(false);
      await sleep(FADE);
      if (!live()) return;
      setShow3d(false);
      await sleep(FADE);
      if (!live()) return;
      setView(null);
    }
    if (live()) setBusy(false);
  };

  const fade = `opacity ${FADE}ms linear`;
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        {/* aria-disabled instead of disabled, so keyboard focus stays on the button during the transition. */}
        <button className="btn" data-primary="true" onClick={busy ? undefined : toggle} aria-disabled={busy}>
          {is3d ? 'Back to 2D' : 'View in 3D'}
        </button>
        {is3d && !busy && <span style={{ fontSize: 13, opacity: 0.7 }}>Drag to orbit, Ctrl / ⌘ + scroll or pinch to zoom.</span>}
      </div>
      <div ref={box} style={{ position: 'relative', height }}>
        <div style={{ height, opacity: hide2d ? 0 : 1, transition: fade, pointerEvents: show3d ? 'none' : undefined }} aria-hidden={hide2d}>
          {chart2d}
        </div>
        {view && (
          <div
            ref={layer}
            style={{ position: 'absolute', inset: 0, opacity: show3d ? 1 : 0, transition: fade, pointerEvents: show3d ? undefined : 'none' }}
            aria-hidden={!show3d}
          >
            {chart3d(view.camera, view.rect)}
          </div>
        )}
      </div>
    </div>
  );
}
