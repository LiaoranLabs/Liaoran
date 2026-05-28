import { useCallback, useMemo, useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

const PULL_HINT = -12;
const PULL_TRIGGER = -100;

/**
 * Pull-down on a tab list reveals the inline search field immediately.
 * A caller may kick off a background collection refresh, but search
 * visibility must not wait on network.
 */
export function usePullToFilter(
  opts?: {
    onRefresh?: () => void | Promise<void>;
    onRevealSearch: () => void;
  },
) {
  const onRefresh = opts?.onRefresh;
  const onRevealSearch = opts?.onRevealSearch;
  const peak = useRef(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const [hintVisible, setHintVisible] = useState(false);

  const revealSearch = useCallback(() => {
    if (inFlight.current) return inFlight.current;

    onRevealSearch?.();
    try {
      const refresh = onRefresh?.();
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
  }, [onRefresh, onRevealSearch]);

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
          void revealSearch();
        }
      },
    }),
    [revealSearch],
  );

  return { hintVisible, listProps };
}
