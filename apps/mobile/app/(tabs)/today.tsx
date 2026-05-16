import { eq, or } from "@tanstack/db";
import { useLiveQuery } from "@tanstack/react-db";
import { CalendarCheck } from "lucide-react-native";
import { useMemo } from "react";
import { FlatList, Text, View } from "react-native";
import { tasksCollection } from "../../src/collections/tasks";
import { EmptyState } from "../../src/components/empty-state";
import { TaskRow } from "../../src/components/task-row";

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

export default function Today() {
  // DB-level filter: status only. Date filter happens in JS below — TanStack
  // DB's comparison operators don't accept nullable Date fields without an
  // isNotNull guard, and filtering 50-200 in-memory rows in JS is microseconds.
  const { data: openTasks } = useLiveQuery((q) =>
    q
      .from({ task: tasksCollection })
      .where(({ task }) =>
        or(eq(task.status, "next"), eq(task.status, "in_progress")),
      ),
  );

  const tasks = useMemo(() => {
    if (!openTasks) return [];
    const cutoff = endOfToday().getTime();
    return openTasks.filter(
      (t) => t.dueDate != null && t.dueDate.getTime() <= cutoff,
    );
  }, [openTasks]);

  return (
    <View className="flex-1 bg-background">
      <View className="px-4 pt-4 pb-2">
        <Text className="text-foreground text-2xl font-semibold">Today</Text>
      </View>

      {tasks.length === 0 ? (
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
