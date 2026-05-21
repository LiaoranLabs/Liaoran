import { router } from "expo-router";
import { useCallback, useMemo, useRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

const PULL_TRIGGER = -100;

/**
 * Pull-down on a tab list refreshes the underlying task collection first,
 * then opens the matching filter sheet.
 *
 * Spread `listProps` onto a FlatList/SectionList and pass `onRefresh` to
 * the list's RefreshControl.
 */
export function usePullToFilter(
  tabKey: string,
  opts?: { onRefresh?: () => void | Promise<void> },
) {
  const peak = useRef(0);
  const inFlight = useRef<Promise<void> | null>(null);

  const refreshThenOpenFilter = useCallback(() => {
    if (inFlight.current) return inFlight.current;

    const run = (async () => {
      try {
        await opts?.onRefresh?.();
      } catch (error) {
        console.error("Pull refresh failed", error);
      }
      router.push(`/filter?tab=${tabKey}`);
    })();

    inFlight.current = run.finally(() => {
      inFlight.current = null;
    });
    return inFlight.current;
  }, [tabKey, opts?.onRefresh]);

  const listProps = useMemo(
    () => ({
      scrollEventThrottle: 16,
      onScrollBeginDrag: () => {
        peak.current = 0;
      },
      onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const y = e.nativeEvent.contentOffset.y;
        if (y < peak.current) peak.current = y;
      },
      onScrollEndDrag: () => {
        const p = peak.current;
        peak.current = 0;
        if (p <= PULL_TRIGGER) {
          void refreshThenOpenFilter();
        }
      },
    }),
    [refreshThenOpenFilter],
  );

  const onRefresh = useCallback(() => {
    void refreshThenOpenFilter();
  }, [refreshThenOpenFilter]);

  return { listProps, onRefresh };
}
