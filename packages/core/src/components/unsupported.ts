import { injectStyles } from './styles';

/** Shown in place of a chart whose renderer cannot draw it (for example a 3D chart on a D3 renderer). */
export const D3_UNSUPPORTED_TITLE = 'D3 does not support this';

/**
 * A notice that fills its (positioned) container, saying the selected renderer
 * cannot draw this chart and which renderers can.
 */
export function unsupportedNotice(doc: Document, title: string, detail: string): HTMLDivElement {
  injectStyles(doc);
  const el = doc.createElement('div');
  el.className = 'rgl-unsupported';
  el.setAttribute('role', 'note');
  const t = doc.createElement('strong');
  t.textContent = title;
  const d = doc.createElement('span');
  d.textContent = detail;
  el.append(t, d);
  return el;
}
