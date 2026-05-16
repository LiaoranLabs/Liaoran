import { useLiveQuery } from "@tanstack/react-db";
import { CalendarOff } from "lucide-react-native";
import { useMemo, useState } from "react";
import { SectionList, Text, View } from "react-native";
import { tasksCollection } from "../../src/collections/tasks";
import { EmptyState } from "../../src/components/empty-state";
import { TaskRow } from "../../src/components/task-row";
import { addDays, groupTasksByDay, startOfDay } from "../../src/lib/agenda";

const INITIAL_WINDOW = 30;
const WINDOW_STEP = 30;

export default function Calendar() {
  const today = useMemo(() => startOfDay(new Date()), []);
  const [windowDays, setWindowDays] = useState(INITIAL_WINDOW);

  // DB-level: pull every task, JS-filter to "has dueDate in window".
  // TanStack DB's comparison ops don't accept nullable Date without an
  // isNotNull guard, and a forward agenda over ~50-500 rows is microseconds.
  const { data: allTasks } = useLiveQuery((q) =>
    q.from({ task: tasksCollection }),
  );

  const sections = useMemo(() => {
    if (!allTasks) return [];
    const windowEnd = addDays(today, windowDays).getTime();
    const inRange = allTasks.filter((t) => {
      if (!t.dueDate) return false;
      const due = t.dueDate.getTime();
      return due >= today.getTime() && due < windowEnd;
    });
    inRange.sort((a, b) => {
      const ad = a.dueDate?.getTime() ?? 0;
      const bd = b.dueDate?.getTime() ?? 0;
      return ad - bd;
    });
    return groupTasksByDay(inRange, { from: today, windowDays });
  }, [allTasks, today, windowDays]);

  const hasAnyTask = sections.some((s) => s.data.length > 0);

  if (!hasAnyTask) {
    return (
      <View className="flex-1 bg-background px-4 pt-6">
        <EmptyState
          icon={CalendarOff}
          title="Agenda is empty"
          description="Tasks with a due date in the next 30 days show up here. Set one from Task Detail."
        />
      </View>
    );
  }

  return (
    <SectionList
      className="flex-1 bg-background"
      sections={sections}
      keyExtractor={(item) => item.id}
      stickySectionHeadersEnabled
      renderSectionHeader={({ section }) => (
        <View className="bg-background px-4 py-2 border-b border-border">
          <Text className="text-muted-foreground text-xs uppercase tracking-wide">
            {section.title}
          </Text>
        </View>
      )}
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
      renderSectionFooter={({ section }) =>
        section.data.length === 0 ? (
          <View className="px-4 py-3">
            <Text className="text-muted-foreground text-sm italic">
              (nothing scheduled)
            </Text>
          </View>
        ) : null
      }
      ItemSeparatorComponent={() => (
        <View className="h-px bg-border mx-4" />
      )}
      onEndReached={() => setWindowDays((d) => d + WINDOW_STEP)}
      onEndReachedThreshold={0.5}
      contentContainerClassName="pb-8"
    />
  );
}
