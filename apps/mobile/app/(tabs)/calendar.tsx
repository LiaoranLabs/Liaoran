import type { Task } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import { router } from "expo-router";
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
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import {
  addDays,
  groupTasksByDay,
  startOfDay,
  type DaySection,
} from "../../src/lib/agenda";
import { matchesAllFilters } from "../../src/lib/task-filters";
import { usePullToFilter } from "../../src/lib/use-pull-to-filter";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";
import { useFilters } from "../../src/stores/filter-store";

const FILTER_KEY = "calendar";
const INITIAL_WINDOW = 30;
const WINDOW_STEP = 30;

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

export default function Calendar() {
  const today = useMemo(() => startOfDay(new Date()), []);
  const [windowDays, setWindowDays] = useState(INITIAL_WINDOW);
  const [refreshing, setRefreshing] = useState(false);
  const [filters] = useFilters(FILTER_KEY);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await tasksCollection.utils.refetch();
    } finally {
      setRefreshing(false);
    }
  }, []);

  const pullProps = usePullToFilter(FILTER_KEY, { onRefresh });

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
      if (!matchesAllFilters(t, filters)) continue;
      // Someday tasks have no dueDate by design — reviewAt is the
      // "look at this again" date that plays the same role for the
      // calendar. Mirror it onto dueDate on a rendered instance so the
      // existing TaskRow / overdue split logic works unchanged; the
      // underlying row stays status=someday with reviewAt set.
      // Matches apps/web/src/pages/calendar.tsx's buildAgenda branch.
      let slotMs: number;
      let instance: Task;
      if (t.status === "someday") {
        if (!t.reviewAt) continue;
        slotMs = t.reviewAt.getTime();
        instance = { ...t, dueDate: t.reviewAt };
      } else {
        if (!t.dueDate) continue;
        slotMs = t.dueDate.getTime();
        instance = t;
      }
      if (slotMs < todayMs) {
        overdue.push(instance);
      } else if (slotMs < windowEnd) {
        inRange.push(instance);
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
        onOpenFilter={() => router.push(`/filter?tab=${FILTER_KEY}`)}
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
          {...pullProps}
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
                      router.push(
                        `/capture?dueDate=${encodeURIComponent(endOfDay(section.date).toISOString())}`,
                      )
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
          ItemSeparatorComponent={() => (
            <View className="h-px bg-border mx-4" />
          )}
          onEndReached={() => setWindowDays((d) => d + WINDOW_STEP)}
          onEndReachedThreshold={0.5}
          contentContainerClassName="pb-8"
        />
      )}

      {pendingId && <UndoToast message="Task deleted" onUndo={undo} />}
    </View>
  );
}
