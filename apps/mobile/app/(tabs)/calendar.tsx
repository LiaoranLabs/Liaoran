import {
  expandRecurrenceInRange,
  getSectionFilterProjectId,
  hasTaskSort,
  deleteLocalTask,
  sortTasksByKeys,
  updateLocalTask,
  type Section,
  type Task,
} from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { router, useFocusEffect } from "expo-router";
import { AlertTriangle, Plus } from "lucide-react-native";
import { memo, useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  SectionList,
  Text,
  View,
  type ListRenderItem,
  type SectionListData,
} from "react-native";
import {
  FilterableListHeader,
  FilterableListSearchRow,
} from "../../src/components/filterable-list-header";
import { Icon as UiIcon } from "../../src/components/ui/icon";
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import {
  addDays,
  groupTasksByDay,
  startOfDay,
  type DaySection,
} from "../../src/lib/agenda";
import {
  isOverdueEligibleTask,
  matchesAllFilters,
  matchesStatus,
  projectIdsToCreateProject,
} from "../../src/lib/task-filters";
import { coerceTaskDate, taskDateTime } from "../../src/lib/task-dates";
import { captureRoute } from "../../src/lib/capture-route";
import { formatCopy } from "../../src/lib/i18n-format";
import { useI18n } from "../../src/lib/i18n";
import { localFirstClient } from "../../src/lib/local-first";
import { cn } from "../../src/lib/utils";
import { useHiddenSearchRowList } from "../../src/lib/use-hidden-search-row-list";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";
import { useFilters } from "../../src/stores/filter-store";
import { useTaskListRefresh } from "../../src/lib/use-task-list-refresh";
import { useSections } from "../../src/hooks/use-sections";

const FILTER_KEY = "calendar";
const INITIAL_WINDOW = 30;
const WINDOW_STEP = 30;
const EMPTY_SECTIONS: Section[] = [];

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

interface CalendarSectionHeaderProps {
  section: Pick<DaySection, "date" | "iso" | "title">;
  projectIds: string[];
}

const CalendarSectionHeader = memo(function CalendarSectionHeader({
  section,
  projectIds,
}: CalendarSectionHeaderProps) {
  const isOverdue = section.iso === OVERDUE_ISO;
  const canAdd = !isOverdue;
  const handleAddTask = useCallback(() => {
    router.push(
      captureRoute({
        dueDate: endOfDay(section.date),
        project: projectIdsToCreateProject(projectIds),
      }),
    );
  }, [projectIds, section.date]);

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
            "text-sm font-medium",
            isOverdue ? "text-due-overdue-foreground" : "text-muted-foreground",
          )}
          numberOfLines={1}
        >
          {section.title}
        </Text>
      </View>
      {canAdd && (
        <Pressable
          onPress={handleAddTask}
          hitSlop={8}
          accessibilityLabel={`Add task on ${section.title}`}
          className="p-1 rounded active:bg-muted/20"
        >
          <UiIcon as={Plus} className="text-muted-foreground" size={16} />
        </Pressable>
      )}
    </View>
  );
});

export default function Calendar() {
  const { t } = useI18n();
  const today = useMemo(() => startOfDay(new Date()), []);
  const [windowDays, setWindowDays] = useState(INITIAL_WINDOW);
  const [filters, setFilters] = useFilters(FILTER_KEY);
  const listRefresh = useTaskListRefresh();
  const hiddenSearchRowList = useHiddenSearchRowList<
    SectionList<Task, DaySection>
  >(filters.search.length > 0);
  useFocusEffect(
    useCallback(() => () => {
      hiddenSearchRowList.forceHide();
    }, [hiddenSearchRowList.forceHide]),
  );

  const { pendingId, queue, undo } = useUndoableDelete();

  // Calendar pulls every task (status splits into overdue / windowed /
  // someday via reviewAt) — the original inline query did the same.
  // Pass kind:"all" + includeArchived so the page filters can decide
  // what to render.
  const { data: allTasks } = useTasks({ kind: "all", includeArchived: true });
  const { data: projects = [] } = useProjects(true);
  const sectionFilterProjectId = getSectionFilterProjectId(filters.projectIds);
  const { data: allSectionsData } = useSections(sectionFilterProjectId, {
    includeArchived: true,
  });
  const allSections = allSectionsData ?? EMPTY_SECTIONS;
  const projectsById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );
  const sectionsById = useMemo(
    () => new Map(allSections.map((section) => [section.id, section])),
    [allSections],
  );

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
        if (!matchesAllFilters(t, filters, { projectsById, sectionsById })) {
          continue;
        }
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
            if (isOverdueEligibleTask(instance)) overdue.push(instance);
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
            if (isMaster && isOverdueEligibleTask(instance)) {
              overdue.push(instance);
            }
          } else if (slotMs < windowEnd) {
            inRange.push(instance);
          }
        }
      }

      const sortCalendarTasks = (tasks: Task[]) =>
        hasTaskSort(filters.sortKeys)
          ? sortTasksByKeys(tasks, filters.sortKeys)
          : [...tasks].sort(
              (a, b) =>
                (taskDateTime(a.dueDate) ?? 0) -
                (taskDateTime(b.dueDate) ?? 0),
            );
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
      projectsById,
      sectionsById,
      t,
    ],
  );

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
          void updateLocalTask(localFirstClient, item.id, { status: "done" });
        }}
        onUncomplete={() => {
          void updateLocalTask(localFirstClient, item.id, { status: "inbox" });
        }}
        onArchive={() => {
          void updateLocalTask(localFirstClient, item.id, {
            status: "archived",
          });
        }}
        onDelete={() => {
          queue(item.id, () => {
            void deleteLocalTask(localFirstClient, item.id);
          });
        }}
      />
    ),
    [filters.statuses, queue],
  );
  const renderTaskItem = useCallback<ListRenderItem<Task>>(
    ({ item }) => renderRow(item),
    [renderRow],
  );
  const renderSectionHeader = useCallback(
    ({ section }: { section: SectionListData<Task, DaySection> }) => (
      <CalendarSectionHeader
        section={section}
        projectIds={filters.projectIds}
      />
    ),
    [filters.projectIds],
  );
  const handleEndReached = useCallback(() => {
    setWindowDays((d) => d + WINDOW_STEP);
  }, []);
  const sections = useMemo(() => buildSections(), [buildSections]);

  if (allTasks === undefined) {
    return (
      <View className="flex-1 bg-background">
        <FilterableListHeader
          title={t("calendar.title")}
          filters={filters}
          projects={projects}
          sections={allSections}
          onFiltersChange={setFilters}
        />
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator />
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-background">
      <FilterableListHeader
        title={t("calendar.title")}
        filters={filters}
        projects={projects}
        sections={allSections}
        onFiltersChange={setFilters}
      />
      <SectionList
        ref={hiddenSearchRowList.ref}
        className="flex-1"
        sections={sections}
        keyExtractor={calendarTaskKey}
        stickySectionHeadersEnabled
        contentOffset={hiddenSearchRowList.contentOffset}
        contentContainerStyle={hiddenSearchRowList.contentContainerStyle}
        onContentSizeChange={hiddenSearchRowList.onContentSizeChange}
        onLayout={hiddenSearchRowList.onLayout}
        refreshing={listRefresh.refreshing}
        onRefresh={listRefresh.onRefresh}
        ListHeaderComponent={
          <FilterableListSearchRow filters={filters} onFiltersChange={setFilters} />
        }
        renderSectionHeader={renderSectionHeader}
        renderItem={renderTaskItem}
        ItemSeparatorComponent={() => <View className="h-px bg-border mx-4" />}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        contentContainerClassName="pb-8"
      />

      {pendingId && (
        <UndoToast message={t("mobile.undo.taskDeleted")} onUndo={undo} />
      )}
    </View>
  );
}
