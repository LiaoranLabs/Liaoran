import { useCallback, useRef, useState } from "react";
import { labelsCollection } from "../collections/labels";
import { projectsCollection } from "../collections/projects";
import { sectionsCollection } from "../collections/sections";
import { tasksCollection } from "../collections/tasks";

export async function refreshTaskListCollections(): Promise<void> {
  await Promise.all([
    tasksCollection.utils.refetch(),
    projectsCollection.utils.refetch(),
    labelsCollection.utils.refetch(),
    sectionsCollection.utils.refetch(),
  ]);
}

export function useTaskListRefresh() {
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);

  const onRefresh = useCallback(() => {
    if (refreshingRef.current) return;

    refreshingRef.current = true;
    setRefreshing(true);
    void refreshTaskListCollections()
      .catch(() => undefined)
      .finally(() => {
        refreshingRef.current = false;
        setRefreshing(false);
      });
  }, []);

  return { refreshing, onRefresh };
}
