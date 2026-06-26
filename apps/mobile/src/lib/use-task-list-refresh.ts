import { useCallback, useRef, useState } from "react";
import { labelsCollection } from "../collections/labels";
import { projectsCollection } from "../collections/projects";
import { sectionsCollection } from "../collections/sections";
import { tasksCollection } from "../collections/tasks";
import { queryClient } from "../query-client";

const TASK_LIST_COLLECTIONS = [
  {
    queryKey: ["tasks-collection"],
    refetch: () => tasksCollection.utils.refetch(),
  },
  {
    queryKey: ["projects-collection"],
    refetch: () => projectsCollection.utils.refetch(),
  },
  {
    queryKey: ["labels-collection"],
    refetch: () => labelsCollection.utils.refetch(),
  },
  {
    queryKey: ["sections-collection"],
    refetch: () => sectionsCollection.utils.refetch(),
  },
] as const;

export async function refreshTaskListCollections(): Promise<void> {
  await Promise.all(
    TASK_LIST_COLLECTIONS.map(({ queryKey }) =>
      queryClient.cancelQueries({ queryKey, exact: true }),
    ),
  );
  await Promise.all(TASK_LIST_COLLECTIONS.map(({ refetch }) => refetch()));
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
