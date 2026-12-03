/**
 * An element's position on screen and its layout size. `getBoundingClientRect()` includes CSS transforms on the
 * element's ancestors (a zoom-to-fit dashboard, a dialog that opens with a scale animation), but the chart draws
 * in layout pixels: `width` / `height` undo that scale, and `sx` / `sy` turn screen offsets into layout ones.
 * Only scaling is undone: under a rotation or skew the size is still right, but pointer positions are not.
 */
export function layoutBox(el: HTMLElement): { left: number; top: number; width: number; height: number; sx: number; sy: number } {
  const r = el.getBoundingClientRect();
  // offsetWidth is the untransformed size, rounded to whole pixels: only a difference beyond that is a transform.
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  // A scale(0) ancestor (a popover's first frame) has no screen size to divide by: use the layout size as is.
  const sx = w > 0 && r.width > 0 && Math.abs(r.width - w) > 1 ? r.width / w : 1;
  const sy = h > 0 && r.height > 0 && Math.abs(r.height - h) > 1 ? r.height / h : 1;
  return { left: r.left, top: r.top, width: r.width > 0 ? r.width / sx : w, height: r.height > 0 ? r.height / sy : h, sx, sy };
}
