import { useSpaceSnapshot } from "../../../src/stores/space-store";
import {
  calendarOverdueDropPatch,
  taskCalendarDate,
  recurringSchedulePatch,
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
import { buildTaskStatusPatch } from "@liaoran/shared/util/task-status-patch";
import { router } from "expo-router";
import { Plus } from "lucide-react-native";
import { memo, useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  SectionList,
  Text,
  View,
  type SectionListRenderItem,
  type SectionListData,
} from "react-native";
import {
  FilterableListHeader,
  FilterableListSearchRow,
} from "../../../src/components/filterable-list-header";
import {
  FlatReorderableTaskList,
  sectionReorderWrite,
  type FlatReorderContext,
  type FlatReorderItem,
  type FlatReorderWrite,
} from "../../../src/components/flat-reorderable-task-list";
import { TaskListRow } from "../../../src/components/reorderable-task-common";
import {
  TASK_LIST_CONTENT_STYLE,
  taskSwipeHandlers,
} from "../../../src/components/task-list-common";
import { Icon as UiIcon } from "../../../src/components/ui/icon";
import { TaskListSectionHeader } from "../../../src/components/task-list-section-header";
import { TaskRow } from "../../../src/components/task-row";
import { TaskStatusNotice } from "../../../src/components/task-status-notice";
import { UndoToast } from "../../../src/components/undo-toast";
import { useTaskStatusChange } from "../../../src/hooks/use-task-status-change";
import {
  addDays,
  groupTasksByDay,
  type DaySection,
} from "../../../src/lib/agenda";
import {
  isOverdueEligibleTask,
  matchesAllFilters,
  matchesStatus,
  projectIdsToCreateProject,
} from "../../../src/lib/task-filters";
import { coerceTaskDate, taskDateTime } from "../../../src/lib/task-dates";
import { captureRoute } from "../../../src/lib/capture-route";
import { formatCopy } from "../../../src/lib/i18n-format";
import { useI18n } from "../../../src/lib/i18n";
import { cn } from "../../../src/lib/utils";
import { useHiddenSearchRowList } from "../../../src/lib/use-hidden-search-row-list";
import { useAgents } from "../../../src/lib/use-agents";
import { useUndoableDelete } from "../../../src/lib/use-undoable-delete";
import { useFilters } from "../../../src/stores/filter-store";
import { useTaskListRefresh } from "../../../src/lib/use-task-list-refresh";
import { useSections } from "../../../src/hooks/use-sections";
import { useToday } from "../../../src/hooks/use-today";

const FILTER_KEY = "calendar";
const INITIAL_WINDOW = 30;
const WINDOW_STEP = 30;
const EMPTY_SECTIONS: Section[] = [];

const OVERDUE_ISO = "__overdue__";

function calendarTaskKey(item: Task): string {
  const dueTime = taskDateTime(item.dueDate);
  return dueTime == null ? item.id : `${item.id}:${dueTime}`;
}

interface CalendarSectionHeaderProps {
  section: Pick<DaySection, "date" | "iso" | "title">;
  projectIds: string[];
  today: Date;
}

const CalendarSectionHeader = memo(function CalendarSectionHeader({
  section,
  projectIds,
  today,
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
    <TaskListSectionHeader
      title={section.title}
      overdue={isOverdue}
      today={!isOverdue && section.date.getTime() === today.getTime()}
      trailing={
        canAdd ? (
          <Pressable
            onPress={handleAddTask}
            hitSlop={8}
            accessibilityLabel={`Add task on ${section.title}`}
            className="p-1 rounded active:opacity-70"
          >
            <UiIcon as={Plus} className="text-muted-foreground" size={16} />
          </Pressable>
        ) : undefined
      }
    />
  );
});

function calendarReorderWrite(
  context: FlatReorderContext,
  sections: DaySection[],
  today: Date,
): FlatReorderWrite | null {
  const { movedTask, targetSectionKey, targetTasks } = context;
  if (targetSectionKey === OVERDUE_ISO) {
    const update = calendarOverdueDropPatch(movedTask, targetTasks, today);
    return update ? { update, scope: taskOrderScope.calendarOverdue() } : null;
  }

  const targetSection = sections.find((s) => s.iso === targetSectionKey);
  if (!targetSection) return null;
  return sectionReorderWrite(
    context,
    taskOrderScope.calendarDay(targetSectionKey),
    () => endOfDay(targetSection.date),
  );
}

export default function Calendar() {
  const { t } = useI18n();
  const { notice, updateStatus } = useTaskStatusChange();
  const snapshot = useSpaceSnapshot();
  const currentUserId =
    snapshot.space?.kind === "organization"
      ? (snapshot.userId ?? undefined)
      : undefined;
  const today = useToday();
  const [windowDays, setWindowDays] = useState(INITIAL_WINDOW);
  const [filters, setFilters] = useFilters(FILTER_KEY);
  const listRefresh = useTaskListRefresh();
  const hiddenSearchRowList = useHiddenSearchRowList<
    SectionList<Task, DaySection> | FlatList<FlatReorderItem>
  >(filters.search.length > 0);
  const { pendingId, queue, undo } = useUndoableDelete();

  const { data: allTasks } = useTasks({ kind: "all", includeArchived: true });
  const { data: agents } = useAgents();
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

  const buildSections = useCallback((): DaySection[] => {
    if (!allTasks) return [];
    const todayMs = today.getTime();
    const windowEnd = addDays(today, windowDays).getTime();
    const recurrenceRangeEnd = new Date(windowEnd - 1);

    const overdue: Task[] = [];
    const inRange: Task[] = [];
    for (const t of allTasks) {
      if (t.id === pendingId) continue;
      if (
        !matchesAllFilters(t, filters, {
          agents,
          currentUserId,
          projectsById,
          sectionsById,
        })
      ) {
        continue;
      }
      if (t.status === "someday") {
        const dueDate = coerceTaskDate(t.dueDate);
        if (!dueDate) continue;
        const slotMs = taskCalendarDate({ ...t, dueDate })!.getTime();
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
        ? expandRecurrenceInRange(
            t.recurrence,
            dueDate,
            recurrenceRangeEnd,
            90,
            t,
          )
        : [dueDate];

      for (const occurrence of occurrences) {
        const instance: Task = {
          ...t,
          ...recurringSchedulePatch(t, occurrence),
        };
        const slotMs = taskCalendarDate(instance)!.getTime();
        const isMaster = occurrence.getTime() === dueDate.getTime();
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
      : sortTasksByManualOrder(overdue, taskOrderScope.calendarOverdue());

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
  }, [
    allTasks,
    agents,
    currentUserId,
    today,
    windowDays,
    pendingId,
    filters,
    projectsById,
    sectionsById,
    t,
  ]);

  const renderTaskRow = useCallback(
    (item: Task, onLongPress?: () => void) => (
      <TaskRow
        task={item}
        onLongPress={onLongPress}
        animateCompleteExit={
          !matchesStatus(
            { ...item, ...buildTaskStatusPatch(item, "done") },
            filters.statuses,
          )
        }
        animateUncompleteExit={
          !matchesStatus({ ...item, status: "inbox" }, filters.statuses)
        }
        animateArchiveExit={
          !matchesStatus({ ...item, status: "archived" }, filters.statuses)
        }
        animateDeleteExit
        {...taskSwipeHandlers(item, queue, updateStatus)}
      />
    ),
    [filters.statuses, queue, updateStatus],
  );
  const renderTaskItem = useCallback<SectionListRenderItem<Task, DaySection>>(
    ({ item, index, section }) => (
      <TaskListRow first={index === 0} last={index === section.data.length - 1}>
        {renderTaskRow(item)}
      </TaskListRow>
    ),
    [renderTaskRow],
  );
  const renderSectionHeader = useCallback(
    ({ section }: { section: SectionListData<Task, DaySection> }) => (
      <CalendarSectionHeader
        section={section}
        projectIds={filters.projectIds}
        today={today}
      />
    ),
    [filters.projectIds, today],
  );
  const handleEndReached = useCallback(() => {
    setWindowDays((d) => d + WINDOW_STEP);
  }, []);
  const sections = useMemo(() => buildSections(), [buildSections]);

  const canReorder = Platform.OS !== "web" && !hasTaskSort(filters.sortKeys);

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
            today={today}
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
  }, [sections, filters.projectIds, today]);

  const onReorderTask = useCallback(
    (context: FlatReorderContext): FlatReorderWrite | null =>
      calendarReorderWrite(context, sections, today),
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
            <FilterableListSearchRow
              filters={filters}
              onFiltersChange={setFilters}
            />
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
          contentContainerStyle={[
            TASK_LIST_CONTENT_STYLE,
            hiddenSearchRowList.contentContainerStyle,
          ]}
          onContentSizeChange={hiddenSearchRowList.onContentSizeChange}
          onLayout={hiddenSearchRowList.onLayout}
          refreshing={listRefresh.refreshing}
          onRefresh={listRefresh.onRefresh}
          ListHeaderComponent={
            <FilterableListSearchRow
              filters={filters}
              onFiltersChange={setFilters}
            />
          }
          renderSectionHeader={renderSectionHeader}
          renderItem={renderTaskItem}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.5}
        />
      )}

      <TaskStatusNotice notice={notice} />
      {pendingId && (
        <UndoToast message={t("mobile.undo.taskDeleted")} onUndo={undo} />
      )}
    </View>
  );
}
