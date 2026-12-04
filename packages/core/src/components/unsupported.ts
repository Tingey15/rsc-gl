import { injectStyles } from './styles';
import { DEFAULT_MESSAGES } from '../i18n/messages';

/**
 * Shown in place of a chart whose renderer cannot draw it (for example a 3D chart on a D3 renderer). Localized
 * hosts pass `messages.unsupported` to `unsupportedNotice` instead.
 */
export const D3_UNSUPPORTED_TITLE = DEFAULT_MESSAGES.unsupported;

/**
 * A notice that fills its (positioned) container, saying the selected renderer
 * cannot draw this chart and which renderers can. Pass the element the notice goes into (rather than
 * its document) to style it inside a shadow root.
 */
export function unsupportedNotice(target: Document | Node, title: string, detail: string): HTMLDivElement {
  injectStyles(target);
  const doc = target.nodeType === 9 ? (target as Document) : target.ownerDocument!;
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
