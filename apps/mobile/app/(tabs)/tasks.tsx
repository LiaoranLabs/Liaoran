import { useLiveQuery } from "@tanstack/react-db";
import { router } from "expo-router";
import { ListTodo } from "lucide-react-native";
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

const FILTER_KEY = "tasks";

export default function Tasks() {
  const [refreshing, setRefreshing] = useState(false);
  const [filters] = useFilters(FILTER_KEY);
  const pullProps = usePullToFilter(FILTER_KEY);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await tasksCollection.utils.refetch();
    } finally {
      setRefreshing(false);
    }
  }, []);

  const { data: allTasks } = useLiveQuery((q) =>
    q.from({ task: tasksCollection }),
  );
  const { data: projects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );

  const { pendingId, queue, undo } = useUndoableDelete();

  const tasks = useMemo(() => {
    if (!allTasks) return null;
    return allTasks.filter(
      (t) => t.id !== pendingId && matchesAllFilters(t, filters),
    );
  }, [allTasks, pendingId, filters]);

  const filtered = !isDefaultFilters(filters);

  return (
    <View className="flex-1 bg-background">
      <FilterableListHeader
        title="Tasks"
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
            <View className="px-4 pt-6">
              <EmptyState
                icon={ListTodo}
                title={filtered ? "No matches" : "No tasks"}
                description={
                  filtered
                    ? "Tap Filter to widen the criteria or Clear to reset."
                    : "Capture something with the + button. New items land here for triage."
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
        ItemSeparatorComponent={() => <View className="h-px bg-border mx-4" />}
        contentContainerClassName="py-2 flex-grow"
      />

      {pendingId && <UndoToast message="Task deleted" onUndo={undo} />}
    </View>
  );
}
