import { router } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

const PULL_HINT = -12;
const PULL_TRIGGER = -100;

/**
 * Pull-down on a tab list refreshes the underlying task collection first,
 * then opens the matching filter sheet. This intentionally avoids native
 * RefreshControl because its spinner remains visible on short lists even
 * when color/offset props are transparent.
 */
export function usePullToFilter(
  tabKey: string,
  opts?: { onRefresh?: () => void | Promise<void> },
) {
  const peak = useRef(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const [hintVisible, setHintVisible] = useState(false);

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
          void refreshThenOpenFilter();
        }
      },
    }),
    [refreshThenOpenFilter],
  );

  return { hintVisible, listProps };
}
