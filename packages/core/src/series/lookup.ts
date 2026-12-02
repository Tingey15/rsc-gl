/**
 * Lookup indexes over a renderer's per-layout arrays. Renderers replace these arrays on every
 * layout (never mutate them), so an index built once per array stays valid for its lifetime and
 * turns per-item lookups (keyboard navigation asks for every item's anchor) from O(n) into O(1).
 */
const cache = new WeakMap<object, Map<unknown, unknown>>();

/** A map built once per `source` object (an array replaced on relayout). */
export function cachedIndex<K, V>(source: object, build: () => Map<K, V>): Map<K, V> {
  let m = cache.get(source) as Map<K, V> | undefined;
  if (!m) {
    m = build();
    cache.set(source, m);
  }
  return m;
}

/** `items` by key (the first item wins, like `Array.find`); a `null` key leaves the item out. */
export function indexBy<T>(items: readonly T[], key: (item: T) => string | null): Map<string, T> {
  return cachedIndex(items, () => {
    const m = new Map<string, T>();
    for (const it of items) {
      const k = key(it);
      if (k !== null && !m.has(k)) m.set(k, it);
    }
    return m;
  });
}
