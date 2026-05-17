import { useLiveQuery } from "@tanstack/react-db";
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
import { TaskFilterSheet } from "../../src/components/task-filter-sheet";
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import {
  DEFAULT_TASK_FILTERS,
  isDefaultFilters,
  matchesAllFilters,
  type TaskFilters,
} from "../../src/lib/task-filters";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";

export default function Tasks() {
  const [refreshing, setRefreshing] = useState(false);
  const [filters, setFilters] = useState<TaskFilters>(DEFAULT_TASK_FILTERS);
  const [sheetOpen, setSheetOpen] = useState(false);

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
        onOpenFilter={() => setSheetOpen(true)}
        projects={projects}
      />

      <FlatList
        className="flex-1"
        data={tasks ?? []}
        keyExtractor={(t) => t.id}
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
            onToggleComplete={() => {
              tasksCollection.update(item.id, (draft) => {
                draft.status = "done";
              });
            }}
            onSwipeComplete={() => {
              tasksCollection.update(item.id, (draft) => {
                draft.status = "done";
              });
            }}
            onSwipeDelete={() => {
              queue(item.id, () => tasksCollection.delete(item.id));
            }}
          />
        )}
        ItemSeparatorComponent={() => <View className="h-px bg-border mx-4" />}
        contentContainerClassName="py-2 flex-grow"
      />

      <TaskFilterSheet
        open={sheetOpen}
        value={filters}
        onApply={setFilters}
        onClose={() => setSheetOpen(false)}
      />

      {pendingId && <UndoToast message="Task deleted" onUndo={undo} />}
    </View>
  );
}
