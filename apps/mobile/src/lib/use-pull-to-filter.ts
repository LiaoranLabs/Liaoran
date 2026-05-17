import { router } from "expo-router";
import { useRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

const PULL_TRIGGER = -100;

/**
 * Pull-down on a tab list does two things at once:
 *  - explicitly fires the caller's onRefresh (so refetch happens even
 *    if RefreshControl's native gesture gets sidetracked by the
 *    upcoming navigation)
 *  - pushes /filter?tab=…  so the user lands in the filter sheet
 *    with refreshed data underneath
 *
 * Spread the returned props onto a FlatList/SectionList.
 */
export function usePullToFilter(
  tabKey: string,
  opts?: { onRefresh?: () => void | Promise<void> },
) {
  const peak = useRef(0);
  return {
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
        void opts?.onRefresh?.();
        router.push(`/filter?tab=${tabKey}`);
      }
    },
  };
}
