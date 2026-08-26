import { useCallback, useEffect, useRef, useState } from "react";

interface Pending {
  id: string;
  commit: () => void;
}

const DEFAULT_UNDO_MS = 5000;





export function useUndoableDelete(undoMs = DEFAULT_UNDO_MS) {
  const [pending, setPending] = useState<Pending | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);


  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, []);

  const queue = useCallback(
    (id: string, commit: () => void) => {
      setPending((prev) => {
        if (prev) prev.commit();
        return { id, commit };
      });
      clearTimer();
      timeoutRef.current = setTimeout(() => {
        commit();
        setPending(null);
        timeoutRef.current = null;
      }, undoMs);
    },
    [clearTimer, undoMs],
  );

  const undo = useCallback(() => {
    clearTimer();
    setPending(null);
  }, [clearTimer]);

  return {
    pendingId: pending?.id ?? null,
    queue,
    undo,
  };
}
