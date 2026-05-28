import { expandRecurrenceInRange, type Task } from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { router } from "expo-router";
import { AlertTriangle, Plus } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  SectionList,
  Text,
  View,
} from "react-native";
import { tasksCollection } from "../../src/collections/tasks";
import { FilterableListHeader } from "../../src/components/filterable-list-header";
import { Icon as UiIcon } from "../../src/components/ui/icon";
import { PullToFilterSurface } from "../../src/components/pull-to-filter-surface";
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import {
  addDays,
  groupTasksByDay,
  startOfDay,
  type DaySection,
} from "../../src/lib/agenda";
import {
  matchesAllFilters,
  matchesStatus,
  sortTasks,
} from "../../src/lib/task-filters";
import { coerceTaskDate, taskDateTime } from "../../src/lib/task-dates";
import { captureRoute } from "../../src/lib/capture-route";
import { formatCopy } from "../../src/lib/i18n-format";
import { useI18n } from "../../src/lib/i18n";
import { cn } from "../../src/lib/utils";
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

function calendarTaskKey(item: Task): string {
  const dueTime = taskDateTime(item.dueDate);
  return dueTime == null ? item.id : `${item.id}:${dueTime}`;
}

export default function Calendar() {
  const { t } = useI18n();
  const today = useMemo(() => startOfDay(new Date()), []);
  const [windowDays, setWindowDays] = useState(INITIAL_WINDOW);
  const [filters, setFilters] = useFilters(FILTER_KEY);
  const [searchVisible, setSearchVisible] = useState(false);

  const onRefresh = useCallback(async () => {
    await tasksCollection.utils.refetch();
  }, []);

  const { pendingId, queue, undo } = useUndoableDelete();

  // Calendar pulls every task (status splits into overdue / windowed /
  // someday via reviewAt) — the original inline query did the same.
  // Pass kind:"all" + includeArchived so the page filters can decide
  // what to render.
  const { data: allTasks } = useTasks({ kind: "all", includeArchived: true });
  const { data: projects = [] } = useProjects(true);

  const buildSections = useCallback(
    (): DaySection[] => {
      if (!allTasks) return [];
      const todayMs = today.getTime();
      const windowEnd = addDays(today, windowDays).getTime();
      const recurrenceRangeEnd = new Date(windowEnd - 1);

      const overdue: Task[] = [];
      const inRange: Task[] = [];
      for (const t of allTasks) {
        if (t.id === pendingId) continue;
        if (!matchesAllFilters(t, filters)) continue;
        // Someday tasks have no dueDate by design — reviewAt is the
        // "look at this again" date that plays the same role for the
        // calendar. Mirror it onto dueDate on a rendered instance so
        // the existing TaskRow / overdue split logic works unchanged;
        // matches apps/web/src/pages/calendar.tsx's buildAgenda branch.
        if (t.status === "someday") {
          const reviewAt = coerceTaskDate(t.reviewAt);
          if (!reviewAt) continue;
          const slotMs = reviewAt.getTime();
          const instance: Task = { ...t, reviewAt, dueDate: reviewAt };
          if (slotMs < todayMs) {
            overdue.push(instance);
          } else if (slotMs < windowEnd) {
            inRange.push(instance);
          }
          continue;
        }

        const dueDate = coerceTaskDate(t.dueDate);
        if (!dueDate) continue;
        const occurrences = t.recurrence
          ? expandRecurrenceInRange(t.recurrence, dueDate, recurrenceRangeEnd)
          : [dueDate];

        for (const occurrence of occurrences) {
          const slotMs = occurrence.getTime();
          const isMaster = occurrence.getTime() === dueDate.getTime();
          const instance: Task = isMaster
            ? { ...t, dueDate }
            : { ...t, dueDate: occurrence };
          if (slotMs < todayMs) {
            if (isMaster) overdue.push(instance);
          } else if (slotMs < windowEnd) {
            inRange.push(instance);
          }
        }
      }

      const sortCalendarTasks = (tasks: Task[]) =>
        filters.sort === "default"
          ? [...tasks].sort(
              (a, b) =>
                (taskDateTime(a.dueDate) ?? 0) -
                (taskDateTime(b.dueDate) ?? 0),
            )
          : sortTasks(tasks, filters.sort);
      const sortedOverdue = sortCalendarTasks(overdue);
      const sortedInRange = sortCalendarTasks(inRange);

      const daySections = groupTasksByDay(sortedInRange, {
        from: today,
        windowDays,
      });
      if (sortedOverdue.length === 0) return daySections;

      const overdueSection: DaySection = {
        iso: OVERDUE_ISO,
        date: today,
        title: formatCopy(t("mobile.filters.overdueCount"), {
          count: sortedOverdue.length,
        }),
        data: sortedOverdue,
      };
      return [overdueSection, ...daySections];
    },
    [
      allTasks,
      today,
      windowDays,
      pendingId,
      filters,
      t,
    ],
  );

  useEffect(() => {
    if (filters.search.length > 0) setSearchVisible(true);
  }, [filters.search]);

  const renderRow = useCallback(
    (item: Task) => (
      <TaskRow
        task={item}
        animateCompleteExit={
          !matchesStatus({ ...item, status: "done" }, filters.statuses)
        }
        animateUncompleteExit={
          !matchesStatus({ ...item, status: "inbox" }, filters.statuses)
        }
        animateArchiveExit={
          !matchesStatus({ ...item, status: "archived" }, filters.statuses)
        }
        animateDeleteExit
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
    ),
    [filters.statuses, queue],
  );

  if (allTasks === undefined) {
    return (
      <View className="flex-1 bg-background">
        <FilterableListHeader
          title={t("calendar.title")}
          filters={filters}
          projects={projects}
          searchVisible={searchVisible}
          onFiltersChange={setFilters}
          onSearchVisibleChange={setSearchVisible}
        />
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator />
        </View>
      </View>
    );
  }

  const sections = buildSections();

  return (
    <View className="flex-1 bg-background">
      <FilterableListHeader
        title={t("calendar.title")}
        filters={filters}
        projects={projects}
        searchVisible={searchVisible}
        onFiltersChange={setFilters}
        onSearchVisibleChange={setSearchVisible}
      />
      <PullToFilterSurface
        onRefresh={onRefresh}
        onRevealSearch={() => setSearchVisible(true)}
      >
        {({ listProps }) => (
          <SectionList
            className="flex-1"
            sections={sections}
            keyExtractor={calendarTaskKey}
            stickySectionHeadersEnabled
            {...listProps}
            renderSectionHeader={({ section }) => {
              const isOverdue = section.iso === OVERDUE_ISO;
              const canAdd = !isOverdue;
              return (
                <View
                  className={cn(
                    "min-h-12 flex-row items-center justify-between border-b px-4 py-3",
                    isOverdue
                      ? "border-due-overdue-border bg-due-overdue"
                      : "border-border bg-card",
                  )}
                >
                  <View className="min-w-0 flex-row items-center gap-2">
                    {isOverdue && (
                      <UiIcon
                        as={AlertTriangle}
                        className="text-due-overdue-foreground"
                        size={17}
                      />
                    )}
                    <Text
                      className={cn(
                        "text-base font-semibold",
                        isOverdue
                          ? "text-due-overdue-foreground"
                          : "text-foreground",
                      )}
                      numberOfLines={1}
                    >
                      {section.title}
                    </Text>
                  </View>
                  {canAdd && (
                    <Pressable
                      onPress={() =>
                        router.push(
                          captureRoute({
                            dueDate: endOfDay(section.date),
                            project: filters.project,
                          }),
                        )
                      }
                      hitSlop={8}
                      accessibilityLabel={`Add task on ${section.title}`}
                      className="p-1 rounded active:bg-muted/20"
                    >
                      <UiIcon
                        as={Plus}
                        className="text-foreground"
                        size={16}
                      />
                    </Pressable>
                  )}
                </View>
              );
            }}
            renderItem={({ item }) => renderRow(item)}
            ItemSeparatorComponent={() => (
              <View className="h-px bg-border mx-4" />
            )}
            onEndReached={() => setWindowDays((d) => d + WINDOW_STEP)}
            onEndReachedThreshold={0.5}
            contentContainerClassName="pb-8"
          />
        )}
      </PullToFilterSurface>

      {pendingId && (
        <UndoToast message={t("mobile.undo.taskDeleted")} onUndo={undo} />
      )}
    </View>
  );
}
