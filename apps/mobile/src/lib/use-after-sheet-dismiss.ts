import { useCallback, useRef } from "react";
import { Platform } from "react-native";

export function useAfterSheetDismiss(): {
  defer: (run: () => void) => void;
  flush: () => void;
} {
  const pending = useRef<(() => void) | null>(null);
  const flush = useCallback(() => {
    const run = pending.current;
    pending.current = null;
    run?.();
  }, []);
  const defer = useCallback(
    (run: () => void) => {
      pending.current = run;
      if (Platform.OS !== "ios") setTimeout(flush, 0);
    },
    [flush],
  );
  return { defer, flush };
}
