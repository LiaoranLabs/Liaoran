import type { Task } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import { Plus } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  SectionList,
  Text,
  View,
} from "react-native";
import { projectsCollection } from "../../src/collections/projects";
import { tasksCollection } from "../../src/collections/tasks";
import { FilterableListHeader } from "../../src/components/filterable-list-header";
import { TaskFilterSheet } from "../../src/components/task-filter-sheet";
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import {
  addDays,
  groupTasksByDay,
  startOfDay,
  type DaySection,
} from "../../src/lib/agenda";
import { useCapture } from "../../src/lib/capture-context";
import {
  DEFAULT_TASK_FILTERS,
  matchesAllFilters,
  type TaskFilters,
} from "../../src/lib/task-filters";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";

// Sentinel iso used by the synthesized "Overdue" section. Headers
// matching this iso don't get an add-task affordance — overdue is a
// derived view, not a real date.
const OVERDUE_ISO = "__overdue__";

// Pre-fill the new task's dueDate at end-of-day of the tapped section
// so it lands in that section (calendar buckets by calendar day).
function endOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(23, 59, 59, 999);
  return out;
}

const INITIAL_WINDOW = 30;
const WINDOW_STEP = 30;

export default function Calendar() {
  const today = useMemo(() => startOfDay(new Date()), []);
  const [windowDays, setWindowDays] = useState(INITIAL_WINDOW);
  const [refreshing, setRefreshing] = useState(false);
  const [filters, setFilters] = useState<TaskFilters>(DEFAULT_TASK_FILTERS);
  const [sheetOpen, setSheetOpen] = useState(false);
  const capture = useCapture();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await tasksCollection.utils.refetch();
    } finally {
      setRefreshing(false);
    }
  }, []);

  const { pendingId, queue, undo } = useUndoableDelete();

  const { data: allTasks } = useLiveQuery((q) =>
    q.from({ task: tasksCollection }),
  );
  const { data: projects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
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
      if (!matchesAllFilters(t, filters)) continue;
      const due = t.dueDate.getTime();
      if (due < todayMs) {
        overdue.push(t);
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
      iso: OVERDUE_ISO,
      date: today,
      title: `Overdue · ${overdue.length}`,
      data: overdue,
    };
    return [overdueSection, ...daySections];
  }, [allTasks, today, windowDays, pendingId, filters]);

  return (
    <View className="flex-1 bg-background">
      <FilterableListHeader
        title="Calendar"
        filters={filters}
        onOpenFilter={() => setSheetOpen(true)}
        projects={projects}
      />

      {allTasks === undefined ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color="#5e6ad2" />
        </View>
      ) : (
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
          renderSectionHeader={({ section }) => {
            const canAdd = section.iso !== OVERDUE_ISO;
            return (
              <View className="bg-background px-4 py-2 border-b border-border flex-row items-center justify-between">
                <Text className="text-muted-foreground text-xs uppercase tracking-wide">
                  {section.title}
                </Text>
                {canAdd && (
                  <Pressable
                    onPress={() =>
                      capture.open({ dueDate: endOfDay(section.date) })
                    }
                    hitSlop={8}
                    accessibilityLabel={`Add task on ${section.title}`}
                    className="p-1 rounded active:bg-muted/20"
                  >
                    <Plus color="#8a8f98" size={16} />
                  </Pressable>
                )}
              </View>
            );
          }}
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
          onEndReached={() => setWindowDays((d) => d + WINDOW_STEP)}
          onEndReachedThreshold={0.5}
          contentContainerClassName="pb-8"
        />
      )}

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
