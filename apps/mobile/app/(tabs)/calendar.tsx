import {
  DAY_MS,
  endOfDay,
  expandRecurrenceInRange,
  getSectionFilterProjectId,
  hasTaskSort,
  sortTasksByManualOrder,
  sortTasksByKeys,
  taskOrderScope,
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
  FlatList,
  Platform,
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
import {
  FlatReorderableTaskList,
  sectionReorderWrite,
  type FlatReorderContext,
  type FlatReorderItem,
  type FlatReorderWrite,
} from "../../src/components/flat-reorderable-task-list";
import { RowSeparator } from "../../src/components/reorderable-task-common";
import { taskSwipeHandlers } from "../../src/components/task-list-common";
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

// Sentinel iso used by the synthesized "Overdue" section. Headers matching
// this iso don't get an add-task affordance — overdue is a derived view, not a
// real date.
const OVERDUE_ISO = "__overdue__";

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
    SectionList<Task, DaySection> | FlatList<FlatReorderItem>
  >(filters.search.length > 0);
  useFocusEffect(
    useCallback(() => () => {
      hiddenSearchRowList.forceHide();
    }, [hiddenSearchRowList.forceHide]),
  );

  const { pendingId, queue, undo } = useUndoableDelete();

  // Calendar pulls every task (status splits into overdue / windowed /
  // parking-lot someday) — the original inline query did the same.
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
        if (t.status === "someday") {
          const dueDate = coerceTaskDate(t.dueDate);
          if (!dueDate) continue;
          const slotMs = dueDate.getTime();
          const instance: Task = { ...t, dueDate };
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

      const sortDayTasks = (tasks: readonly Task[], iso: string) =>
        hasTaskSort(filters.sortKeys)
          ? sortTasksByKeys(tasks, filters.sortKeys)
          : sortTasksByManualOrder(tasks, taskOrderScope.calendarDay(iso));
      const sortedOverdue = hasTaskSort(filters.sortKeys)
        ? sortTasksByKeys(overdue, filters.sortKeys)
        : [...overdue].sort(
            (a, b) =>
              (taskDateTime(a.dueDate) ?? 0) -
              (taskDateTime(b.dueDate) ?? 0),
          );

      const daySections = groupTasksByDay(inRange, {
        from: today,
        windowDays,
      }).map((section) =>
        section.data.length === 0
          ? section
          : { ...section, data: sortDayTasks(section.data, section.iso) },
      );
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

  const renderTaskRow = useCallback(
    (item: Task, onLongPress?: () => void) => (
      <TaskRow
        task={item}
        onLongPress={onLongPress}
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
        {...taskSwipeHandlers(item, queue)}
      />
    ),
    [filters.statuses, queue],
  );
  const renderTaskItem = useCallback<ListRenderItem<Task>>(
    ({ item }) => renderTaskRow(item),
    [renderTaskRow],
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

  // Long-press-to-reorder is native-only and only in manual order (a task sort
  // supplies the order instead). Web keeps the SectionList.
  const canReorder =
    Platform.OS !== "web" && !hasTaskSort(filters.sortKeys);

  const flatItems = useMemo<FlatReorderItem[]>(() => {
    const items: FlatReorderItem[] = [];
    for (const section of sections) {
      items.push({
        type: "header",
        key: `h:${section.iso}`,
        sectionKey: section.iso,
        element: (
          <CalendarSectionHeader
            section={section}
            projectIds={filters.projectIds}
          />
        ),
      });
      for (const task of section.data) {
        items.push({
          type: "task",
          key: calendarTaskKey(task),
          sectionKey: section.iso,
          task,
        });
      }
    }
    return items;
  }, [sections, filters.projectIds]);

  const onReorderTask = useCallback(
    (context: FlatReorderContext): FlatReorderWrite | null => {
      const { movedTask, targetSectionKey, targetTasks } = context;
      // DEBT: Overdue has no manual-order scope, so a manual drop position is
      // encoded as a synthetic past due date (midpoint of the neighbours' due
      // times). Giving Overdue a real order scope would remove this — see
      // Today's `today:overdue` bucket, which orders properly.
      if (targetSectionKey === OVERDUE_ISO) {
        const at = targetTasks.findIndex((task) => task.id === movedTask.id);
        const prev = at > 0 ? targetTasks[at - 1] : undefined;
        const next =
          at >= 0 && at < targetTasks.length - 1 ? targetTasks[at + 1] : undefined;
        const prevMs = prev ? taskDateTime(prev.dueDate) : null;
        const nextMs = next ? taskDateTime(next.dueDate) : null;
        const todayMs = today.getTime();
        let dueMs: number;
        if (prevMs != null && nextMs != null) dueMs = Math.floor((prevMs + nextMs) / 2);
        else if (prevMs != null) dueMs = Math.floor((prevMs + todayMs) / 2);
        else if (nextMs != null) dueMs = nextMs - DAY_MS;
        else dueMs = todayMs - DAY_MS;
        if (dueMs >= todayMs) dueMs = todayMs - 1;
        return { update: { dueDate: new Date(dueMs) } };
      }

      const targetSection = sections.find((s) => s.iso === targetSectionKey);
      if (!targetSection) return null;
      return sectionReorderWrite(
        context,
        taskOrderScope.calendarDay(targetSectionKey),
        () => endOfDay(targetSection.date),
      );
    },
    [sections, today],
  );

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
      {canReorder ? (
        <FlatReorderableTaskList
          items={flatItems}
          liveTasks={allTasks}
          onReorderTask={onReorderTask}
          renderRow={renderTaskRow}
          header={
            <FilterableListSearchRow filters={filters} onFiltersChange={setFilters} />
          }
          refreshing={listRefresh.refreshing}
          onRefresh={listRefresh.onRefresh}
          onEndReached={handleEndReached}
          listRef={hiddenSearchRowList.ref}
          contentOffset={hiddenSearchRowList.contentOffset}
          contentContainerStyle={hiddenSearchRowList.contentContainerStyle}
          onContentSizeChange={hiddenSearchRowList.onContentSizeChange}
          onListLayout={hiddenSearchRowList.onLayout}
        />
      ) : (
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
          ItemSeparatorComponent={RowSeparator}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.5}
          contentContainerClassName="pb-8"
        />
      )}

      {pendingId && (
        <UndoToast message={t("mobile.undo.taskDeleted")} onUndo={undo} />
      )}
    </View>
  );
}
