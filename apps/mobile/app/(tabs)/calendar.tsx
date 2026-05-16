import type { Task } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  SectionList,
  Text,
  View,
} from "react-native";
import { tasksCollection } from "../../src/collections/tasks";
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import {
  addDays,
  groupTasksByDay,
  startOfDay,
  type DaySection,
} from "../../src/lib/agenda";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";

const INITIAL_WINDOW = 30;
const WINDOW_STEP = 30;

function isOpen(t: Task): boolean {
  return t.status !== "done" && t.status !== "archived";
}

export default function Calendar() {
  const today = useMemo(() => startOfDay(new Date()), []);
  const [windowDays, setWindowDays] = useState(INITIAL_WINDOW);
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await tasksCollection.utils.refetch();
    } finally {
      setRefreshing(false);
    }
  }, []);

  const { pendingId, queue, undo } = useUndoableDelete();

  // DB-level: pull every task, JS-filter into overdue + forward window.
  // TanStack DB's comparison ops don't accept nullable Date without an
  // isNotNull guard, and a forward agenda over ~50-500 rows is microseconds.
  const { data: allTasks } = useLiveQuery((q) =>
    q.from({ task: tasksCollection }),
  );

  const sections = useMemo<DaySection[]>(() => {
    if (!allTasks) return [];
    const todayMs = today.getTime();
    const windowEnd = addDays(today, windowDays).getTime();

    const overdue: Task[] = [];
    const inRange: Task[] = [];
    for (const t of allTasks) {
      if (t.id === pendingId) continue;
      if (!t.dueDate) continue;
      const due = t.dueDate.getTime();
      if (due < todayMs) {
        if (isOpen(t)) overdue.push(t);
      } else if (due < windowEnd) {
        inRange.push(t);
      }
    }

    overdue.sort((a, b) => {
      const ad = a.dueDate?.getTime() ?? 0;
      const bd = b.dueDate?.getTime() ?? 0;
      return ad - bd;
    });
    inRange.sort((a, b) => {
      const ad = a.dueDate?.getTime() ?? 0;
      const bd = b.dueDate?.getTime() ?? 0;
      return ad - bd;
    });

    const daySections = groupTasksByDay(inRange, { from: today, windowDays });
    if (overdue.length === 0) return daySections;

    // Synthesize an "Overdue" section at the top. iso/date fields are
    // placeholders — only title + data drive rendering for this row.
    const overdueSection: DaySection = {
      iso: "__overdue__",
      date: today,
      title: `Overdue · ${overdue.length}`,
      data: overdue,
    };
    return [overdueSection, ...daySections];
  }, [allTasks, today, windowDays, pendingId]);

  if (allTasks === undefined) {
    return (
      <View className="flex-1 bg-background items-center justify-center">
        <ActivityIndicator color="#5e6ad2" />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-background">
    <SectionList
      className="flex-1"
      sections={sections}
      keyExtractor={(item) => item.id}
      stickySectionHeadersEnabled
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void onRefresh()}
          tintColor="#5e6ad2"
        />
      }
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
            queue(item.id, () => tasksCollection.delete(item.id));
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
      {pendingId && <UndoToast message="Task deleted" onUndo={undo} />}
    </View>
  );
}
