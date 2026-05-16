import { eq } from "@tanstack/db";
import { useLiveQuery } from "@tanstack/react-db";
import { Inbox as InboxIcon } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  View,
} from "react-native";
import { EmptyState } from "../../src/components/empty-state";
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import { tasksCollection } from "../../src/collections/tasks";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";

export default function Inbox() {
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await tasksCollection.utils.refetch();
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Live query — re-evaluates locally when the collection mutates,
  // so a Capture insert appears instantly.
  const { data: tasks } = useLiveQuery((q) =>
    q
      .from({ task: tasksCollection })
      .where(({ task }) => eq(task.status, "inbox")),
  );

  const { pendingId, queue, undo } = useUndoableDelete();
  const visibleTasks = useMemo(
    () => (tasks ?? []).filter((t) => t.id !== pendingId),
    [tasks, pendingId],
  );

  return (
    <View className="flex-1 bg-background">
    <FlatList
      className="flex-1"
      data={visibleTasks}
      keyExtractor={(t) => t.id}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void onRefresh()}
          tintColor="#5e6ad2"
        />
      }
      ListEmptyComponent={
        tasks === undefined ? (
          <View className="flex-1 items-center justify-center pt-12">
            <ActivityIndicator color="#5e6ad2" />
          </View>
        ) : (
          <View className="px-4 pt-6">
            <EmptyState
              icon={InboxIcon}
              title="Inbox is clean"
              description="Capture something with the + button. New items land here for clarification."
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
      {pendingId && <UndoToast message="Task deleted" onUndo={undo} />}
    </View>
  );
}
