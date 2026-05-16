import { useLiveQuery } from "@tanstack/react-db";
import { CalendarCheck } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  Text,
  View,
} from "react-native";
import { tasksCollection } from "../../src/collections/tasks";
import { EmptyState } from "../../src/components/empty-state";
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

export default function Today() {
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await tasksCollection.utils.refetch();
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Mirror web's today-page filter: any open task (not done, not archived)
  // with a dueDate ≤ end of today. Inbox tasks count too — web doesn't
  // gate Today on status ∈ {next, in_progress}. Date filter happens in JS
  // because TanStack DB's comparison ops don't accept nullable Date fields.
  const { data: allTasks } = useLiveQuery((q) =>
    q.from({ task: tasksCollection }),
  );

  const { pendingId, queue, undo } = useUndoableDelete();

  const tasks = useMemo(() => {
    if (!allTasks) return null;
    const cutoff = endOfToday().getTime();
    return allTasks.filter((t) => {
      if (t.id === pendingId) return false;
      if (t.status === "done" || t.status === "archived") return false;
      if (t.dueDate == null) return false;
      return t.dueDate.getTime() <= cutoff;
    });
  }, [allTasks, pendingId]);

  return (
    <View className="flex-1 bg-background">
      <View className="px-4 pt-4 pb-2">
        <Text className="text-foreground text-2xl font-semibold">Today</Text>
      </View>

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
            <View className="px-4 pt-4">
              <EmptyState
                icon={CalendarCheck}
                title="Nothing on Today"
                description="Tasks with a due date of today or earlier show up here. Add a due date from Task Detail."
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
        ItemSeparatorComponent={() => (
          <View className="h-px bg-border mx-4" />
        )}
        contentContainerClassName="py-2 flex-grow"
      />
      {pendingId && <UndoToast message="Task deleted" onUndo={undo} />}
    </View>
  );
}
