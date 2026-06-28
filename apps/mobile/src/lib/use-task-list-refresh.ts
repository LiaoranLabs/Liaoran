import { useCallback, useRef, useState } from "react";
import { refreshLocalData } from "@liaoran/shared";
import { localFirstClient } from "./local-first";

export async function refreshTaskListData(): Promise<void> {
  await refreshLocalData(localFirstClient);
}

export function useTaskListRefresh() {
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);

  const onRefresh = useCallback(() => {
    if (refreshingRef.current) return;

    refreshingRef.current = true;
    setRefreshing(true);
    void refreshTaskListData()
      .catch(() => undefined)
      .finally(() => {
        refreshingRef.current = false;
        setRefreshing(false);
      });
  }, []);

  return { refreshing, onRefresh };
}
