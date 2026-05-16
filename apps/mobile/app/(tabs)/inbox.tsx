import { eq } from "@tanstack/db";
import { useLiveQuery } from "@tanstack/react-db";
import { Inbox as InboxIcon } from "lucide-react-native";
import { ActivityIndicator, FlatList, View } from "react-native";
import { EmptyState } from "../../src/components/empty-state";
import { TaskRow } from "../../src/components/task-row";
import { tasksCollection } from "../../src/collections/tasks";

export default function Inbox() {
  // Live query — re-evaluates locally when the collection mutates,
  // so a Capture insert appears instantly.
  const { data: tasks } = useLiveQuery((q) =>
    q
      .from({ task: tasksCollection })
      .where(({ task }) => eq(task.status, "inbox")),
  );

  if (tasks === undefined) {
    return (
      <View className="flex-1 bg-background items-center justify-center">
        <ActivityIndicator color="#5e6ad2" />
      </View>
    );
  }

  if (tasks.length === 0) {
    return (
      <View className="flex-1 bg-background px-4 pt-6">
        <EmptyState
          icon={InboxIcon}
          title="Inbox is clean"
          description="Capture something with the + button. New items land here for clarification."
        />
      </View>
    );
  }

  return (
    <FlatList
      className="flex-1 bg-background"
      data={tasks}
      keyExtractor={(t) => t.id}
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
            tasksCollection.delete(item.id);
          }}
        />
      )}
      ItemSeparatorComponent={() => (
        <View className="h-px bg-border mx-4" />
      )}
      contentContainerClassName="py-2"
    />
  );
}
