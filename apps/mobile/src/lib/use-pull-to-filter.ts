import { router } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

const PULL_HINT = -12;
const PULL_TRIGGER = -100;

/**
 * Pull-down on a tab list opens the matching filter sheet immediately.
 * A caller may kick off a background collection refresh, but opening
 * Filters must not wait on network.
 */
export function usePullToFilter(
  tabKey: string,
  opts?: { onRefresh?: () => void | Promise<void> },
) {
  const peak = useRef(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const [hintVisible, setHintVisible] = useState(false);

  const openFilter = useCallback(() => {
    if (inFlight.current) return inFlight.current;

    router.push(`/filter?tab=${tabKey}`);
    try {
      const refresh = opts?.onRefresh?.();
      void Promise.resolve(refresh).catch((error) => {
        console.error("Pull refresh failed", error);
      });
    } catch (error) {
      console.error("Pull refresh failed", error);
    }

    inFlight.current = Promise.resolve().finally(() => {
      inFlight.current = null;
    });
    return inFlight.current;
  }, [tabKey, opts?.onRefresh]);

  const listProps = useMemo(
    () => ({
      alwaysBounceVertical: true,
      bounces: true,
      overScrollMode: "always" as const,
      scrollEventThrottle: 16,
      onScrollBeginDrag: () => {
        peak.current = 0;
      },
      onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const y = e.nativeEvent.contentOffset.y;
        if (y < peak.current) peak.current = y;
        setHintVisible(y <= PULL_HINT);
      },
      onScrollEndDrag: () => {
        const p = peak.current;
        peak.current = 0;
        setHintVisible(false);
        if (p <= PULL_TRIGGER) {
          void openFilter();
        }
      },
    }),
    [openFilter],
  );

  return { hintVisible, listProps };
}
