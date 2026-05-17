import { router } from "expo-router";
import { useRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

const PULL_TRIGGER = -100;

/**
 * Spread the returned props onto a FlatList/SectionList. Pulling past
 * PULL_TRIGGER and releasing pushes /filter?tab=… ; RefreshControl
 * stays as-is so a deep pull also refreshes.
 */
export function usePullToFilter(tabKey: string) {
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
      if (p <= PULL_TRIGGER) router.push(`/filter?tab=${tabKey}`);
    },
  };
}
