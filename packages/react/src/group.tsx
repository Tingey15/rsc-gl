import { createContext, useContext, useEffect, useId, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { findSyncGroup, getSyncGroup, systemColorScheme, watchColorScheme, type ChartOptions, type ColorScheme, type LinkedSelectionEntry, type SyncGroup } from '@rsc-gl/core';

/** Link settings a `<ChartGroup>` hands to every chart below it. */
export interface ChartGroupContextValue {
  syncId: string;
  syncZoom?: boolean;
  syncHover?: boolean;
  syncSelection?: boolean;
}

const GroupContext = createContext<ChartGroupContextValue | null>(null);

export interface ChartGroupProps {
  /** Id of the group (charts outside this element with the same `syncId` join it too). Generated when omitted. */
  syncId?: string;
  /** Follow zoom windows across the group (charts with a compatible x axis). Default true. */
  syncZoom?: boolean;
  /** Follow hover across the group: crosshair, tooltip and highlight at the same x / item. Default true. */
  syncHover?: boolean;
  /** Share brush (marquee) selections across the group. Default true. */
  syncSelection?: boolean;
  /**
   * 'single' (default): one brush in the group at a time. 'multiple': every chart keeps its own brush, and
   * `onSelectionChange` receives them all (crossfilter-style filtering).
   */
  selectionMode?: 'single' | 'multiple';
  /** Called whenever a brush in the group is drawn, moved or cleared. */
  onSelectionChange?: (selections: LinkedSelectionEntry[]) => void;
  children?: ReactNode;
}

/**
 * Links every chart inside it: hover (crosshair and tooltip at the same x value, or the same item), zoom windows
 * and brush selections are shared. Charts keep their own keyboard focus and screen-reader announcements. A chart's
 * own `syncId` prop wins over the group's.
 */
export function ChartGroup({ syncId, syncZoom, syncHover, syncSelection, selectionMode, onSelectionChange, children }: ChartGroupProps) {
  const auto = useId();
  const id = syncId ?? `rgl-group${auto}`;
  const value = useMemo<ChartGroupContextValue>(() => ({ syncId: id, syncZoom, syncHover, syncSelection }), [id, syncZoom, syncHover, syncSelection]);
  const latest = useRef(onSelectionChange);
  latest.current = onSelectionChange;
  useEffect(() => {
    // Listening keeps the group (and its settings) alive while this element is mounted; it is dropped after.
    const group = getSyncGroup(id);
    group.selectionMode = selectionMode ?? 'single';
    return group.onSelectionChange((list) => latest.current?.(list));
  }, [id, selectionMode]);
  return <GroupContext.Provider value={value}>{children}</GroupContext.Provider>;
}

/** The link settings of the surrounding `<ChartGroup>`, or null. */
export function useChartGroupContext(): ChartGroupContextValue | null {
  return useContext(GroupContext);
}

/**
 * The surrounding chart group (or the one named by `syncId`): its brush selections and a way to clear them.
 * `group()` is undefined until a chart joins.
 */
export function useChartGroup(syncId?: string): { syncId: string | undefined; group(): SyncGroup | undefined; clearSelection(): void } {
  const ctx = useContext(GroupContext);
  const id = syncId ?? ctx?.syncId;
  return useMemo(
    () => ({
      syncId: id,
      group: () => (id ? findSyncGroup(id) : undefined),
      clearSelection: () => {
        if (id) findSyncGroup(id)?.clearSelection();
      },
    }),
    [id],
  );
}

/** Options with the surrounding group's link settings filled in (a chart's own `syncId` wins). */
export function withGroup(options: ChartOptions, group: ChartGroupContextValue | null): ChartOptions {
  if (!group || options.syncId !== undefined) return options;
  return {
    ...options,
    syncId: group.syncId,
    syncZoom: options.syncZoom ?? group.syncZoom,
    syncHover: options.syncHover ?? group.syncHover,
    syncSelection: options.syncSelection ?? group.syncSelection,
  };
}

const subscribe = (cb: () => void) => watchColorScheme(() => cb());
const noSubscribe = () => () => {};
const serverScheme = (): ColorScheme => 'light';

/**
 * A concrete color scheme for a `colorScheme` prop: 'auto' follows the system setting and re-renders when it changes
 * (light during server rendering and hydration).
 */
export function useColorScheme(scheme: ColorScheme | 'auto' | undefined): ColorScheme {
  // Only 'auto' listens to the system setting.
  const system = useSyncExternalStore(scheme === 'auto' ? subscribe : noSubscribe, () => (scheme === 'auto' ? systemColorScheme() : 'light'), serverScheme);
  return scheme === 'auto' ? system : (scheme ?? 'light');
}
