import type { HierarchyNode } from 'd3-hierarchy';
import type { TreemapNode } from '../types-extra';

/** Separator of node names in hierarchy point keys (`'Technology / Cloud'`). */
export const PATH_SEP = ' / ';

/**
 * The node a `focus` path names, walking down while each step exists and has children: an unknown name
 * or a leaf stops at the deepest group reached (so a stale or partial path still shows something).
 */
export function focusNode<T extends { name: string }>(root: HierarchyNode<T>, path: readonly string[] | undefined): HierarchyNode<T> {
  let n = root;
  for (const name of path ?? []) {
    const c = n.children?.find((ch) => ch.data.name === name);
    if (!c?.children?.length) break;
    n = c;
  }
  return n;
}

/** The same walk on plain node data: the valid prefix of `path` (only nodes with children). */
export function resolveFocusPath(root: TreemapNode | undefined, path: readonly string[] | undefined): string[] {
  const out: string[] = [];
  let n = root;
  for (const name of path ?? []) {
    const c = n?.children?.find((ch) => ch.name === name);
    if (!c?.children?.length) break;
    out.push(name);
    n = c;
  }
  return out;
}

/** Names from the root's children down to `n` (empty for the root). */
export const namesTo = <T extends { name: string }>(n: HierarchyNode<T>): string[] =>
  n
    .ancestors()
    .reverse()
    .slice(1)
    .map((a) => a.data.name);
