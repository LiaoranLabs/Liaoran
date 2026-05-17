import { useLiveQuery } from "@tanstack/react-db";
import { router } from "expo-router";
import { CalendarCheck } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  View,
} from "react-native";
import { projectsCollection } from "../../src/collections/projects";
import { tasksCollection } from "../../src/collections/tasks";
import { EmptyState } from "../../src/components/empty-state";
import { FilterableListHeader } from "../../src/components/filterable-list-header";
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import {
  isDefaultFilters,
  matchesAllFilters,
} from "../../src/lib/task-filters";
import { usePullToFilter } from "../../src/lib/use-pull-to-filter";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";
import { useFilters } from "../../src/stores/filter-store";

const FILTER_KEY = "today";

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

export default function Today() {
  const [refreshing, setRefreshing] = useState(false);
  const [filters] = useFilters(FILTER_KEY);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await tasksCollection.utils.refetch();
    } finally {
      setRefreshing(false);
    }
  }, []);

  const pullProps = usePullToFilter(FILTER_KEY, { onRefresh });

  const { data: allTasks } = useLiveQuery((q) =>
    q.from({ task: tasksCollection }),
  );
  const { data: projects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );

  const { pendingId, queue, undo } = useUndoableDelete();

  const tasks = useMemo(() => {
    if (!allTasks) return null;
    const cutoff = endOfToday().getTime();
    return allTasks.filter((t) => {
      if (t.id === pendingId) return false;
      if (t.dueDate == null) return false;
      if (t.dueDate.getTime() > cutoff) return false;
      return matchesAllFilters(t, filters);
    });
  }, [allTasks, pendingId, filters]);

  const filtered = !isDefaultFilters(filters);

  return (
    <View className="flex-1 bg-background">
      <FilterableListHeader
        title="Today"
        filters={filters}
        onOpenFilter={() => router.push(`/filter?tab=${FILTER_KEY}`)}
        projects={projects}
      />

      <FlatList
        className="flex-1"
        data={tasks ?? []}
        keyExtractor={(t) => t.id}
        {...pullProps}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void onRefresh()}
            tintColor="#5e6ad2"
          />
        }
        ListEmptyComponent={
          tasks === null ? (
            <View className="flex-1 items-center justify-center pt-12">
              <ActivityIndicator color="#5e6ad2" />
            </View>
          ) : (
            <View className="px-4 pt-4">
              <EmptyState
                icon={CalendarCheck}
                title={filtered ? "No matches today" : "Nothing on Today"}
                description={
                  filtered
                    ? "Tap Filter to widen the criteria or Clear to reset."
                    : "Tasks with a due date of today or earlier show up here. Add a due date from Task Detail."
                }
              />
            </View>
          )
        }
        renderItem={({ item }) => (
          <TaskRow
            task={item}
            onComplete={() => {
              tasksCollection.update(item.id, (draft) => {
                draft.status = "done";
              });
            }}
            onUncomplete={() => {
              tasksCollection.update(item.id, (draft) => {
                draft.status = "inbox";
              });
            }}
            onArchive={() => {
              tasksCollection.update(item.id, (draft) => {
                draft.status = "archived";
              });
            }}
            onDelete={() => {
              queue(item.id, () => tasksCollection.delete(item.id));
            }}
          />
        )}
        ItemSeparatorComponent={() => (
          <View className="h-px bg-border mx-4" />
        )}
        contentContainerClassName="py-2 flex-grow"
      />

      {pendingId && <UndoToast message="Task deleted" onUndo={undo} />}
    </View>
  );
}
