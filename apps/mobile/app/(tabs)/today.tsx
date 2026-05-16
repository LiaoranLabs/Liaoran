import { useLiveQuery } from "@tanstack/react-db";
import { CalendarCheck } from "lucide-react-native";
import { useMemo } from "react";
import { ActivityIndicator, FlatList, Text, View } from "react-native";
import { tasksCollection } from "../../src/collections/tasks";
import { EmptyState } from "../../src/components/empty-state";
import { TaskRow } from "../../src/components/task-row";

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

export default function Today() {
  // Mirror web's today-page filter: any open task (not done, not archived)
  // with a dueDate ≤ end of today. Inbox tasks count too — web doesn't
  // gate Today on status ∈ {next, in_progress}. Date filter happens in JS
  // because TanStack DB's comparison ops don't accept nullable Date fields.
  const { data: allTasks } = useLiveQuery((q) =>
    q.from({ task: tasksCollection }),
  );

  const tasks = useMemo(() => {
    if (!allTasks) return null;
    const cutoff = endOfToday().getTime();
    return allTasks.filter((t) => {
      if (t.status === "done" || t.status === "archived") return false;
      if (t.dueDate == null) return false;
      return t.dueDate.getTime() <= cutoff;
    });
  }, [allTasks]);

  return (
    <View className="flex-1 bg-background">
      <View className="px-4 pt-4 pb-2">
        <Text className="text-foreground text-2xl font-semibold">Today</Text>
      </View>

      {tasks === null ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color="#5e6ad2" />
        </View>
      ) : tasks.length === 0 ? (
        <View className="px-4 pt-4">
          <EmptyState
            icon={CalendarCheck}
            title="Nothing on Today"
            description="Tasks with a due date of today or earlier show up here. Add a due date from Task Detail."
          />
        </View>
      ) : (
        <FlatList
          className="flex-1"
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
      )}
    </View>
  );
}
