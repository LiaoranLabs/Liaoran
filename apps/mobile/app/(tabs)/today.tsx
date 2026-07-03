import { useFocusEffect } from "expo-router";
import {
  endOfDay,
  getSectionFilterProjectId,
  groupOverdueVsToday,
  hasTaskSort,
  sortTasksByManualOrder,
  sortTasksByKeys,
  taskOrderScope,
  type Section,
  type Task,
  type TaskSortKey,
} from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { AlertTriangle, CalendarCheck } from "lucide-react-native";
import { useCallback, useMemo } from "react";
import {
  FlatList,
  Platform,
  SectionList,
  Text,
  View,
  type ListRenderItem,
} from "react-native";
import {
  EMPTY_STATE_LIST_CONTAINER_CLASS,
  EmptyState,
} from "../../src/components/empty-state";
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
import { TaskRow } from "../../src/components/task-row";
import { Icon as UiIcon } from "../../src/components/ui/icon";
import { UndoToast } from "../../src/components/undo-toast";
import { startOfDay } from "../../src/lib/agenda";
import {
  isDefaultFilters,
  matchesAllFilters,
  matchesStatus,
} from "../../src/lib/task-filters";
import { formatCopy } from "../../src/lib/i18n-format";
import { useI18n } from "../../src/lib/i18n";
import { cn } from "../../src/lib/utils";
import { useHiddenSearchRowList } from "../../src/lib/use-hidden-search-row-list";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";
import { useFilters } from "../../src/stores/filter-store";
import { useTaskListRefresh } from "../../src/lib/use-task-list-refresh";
import { useSections } from "../../src/hooks/use-sections";

const FILTER_KEY = "today";
const OVERDUE_ISO = "__overdue__";
const TODAY_ISO = "__today__";
const EMPTY_SECTIONS: Section[] = [];

type TodayBucket = "overdue" | "today";

interface TodaySection {
  iso: string;
  title: string;
  bucket: TodayBucket;
  data: Task[];
}

function sortTodayTasks(
  tasks: readonly Task[],
  bucket: TodayBucket,
  sortKeys: readonly TaskSortKey[],
): Task[] {
  return hasTaskSort(sortKeys)
    ? sortTasksByKeys(tasks, sortKeys)
    : sortTasksByManualOrder(tasks, `${taskOrderScope.today()}:${bucket}`);
}

function TodaySectionHeader({
  isOverdue,
  title,
}: {
  isOverdue: boolean;
  title: string;
}) {
  return (
    <View
      className={cn(
        "min-h-12 flex-row items-center border-b px-4 py-3",
        isOverdue ? "border-due-overdue-border bg-due-overdue" : "border-border bg-card",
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
            isOverdue ? "text-due-overdue-foreground" : "text-foreground",
          )}
          numberOfLines={1}
        >
          {title}
        </Text>
      </View>
    </View>
  );
}

export default function Today() {
  const { t } = useI18n();
  const today = useMemo(() => startOfDay(new Date()), []);
  const [filters, setFilters] = useFilters(FILTER_KEY);
  const listRefresh = useTaskListRefresh();
  const hiddenSearchRowList = useHiddenSearchRowList<
    SectionList<Task, TodaySection> | FlatList<FlatReorderItem>
  >(filters.search.length > 0);
  // Today aggregates across kinds + statuses (e.g. someday review-at,
  // done items still in window). Match the original inline query that
  // pulled every task by passing kind:"all" + includeArchived; the
  // inline header filters narrow it locally.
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

  useFocusEffect(
    useCallback(() => () => {
      hiddenSearchRowList.forceHide();
    }, [hiddenSearchRowList.forceHide]),
  );

  const { pendingId, queue, undo } = useUndoableDelete();

  const contentFiltered = !isDefaultFilters({ ...filters, sortKeys: [] });
  const isLoading = allTasks === undefined;

  // Shared by both paths. On the reorderable list `onLongPress` is the drag
  // trigger; on the SectionList it's omitted (swipe stays horizontal-only).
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

  const sections = useMemo<TodaySection[]>(() => {
    if (!allTasks) return [];
    const candidates: Task[] = [];

    for (const task of allTasks) {
      if (task.id === pendingId) continue;
      if (!matchesAllFilters(task, filters, { projectsById, sectionsById })) {
        continue;
      }
      candidates.push(task);
    }

    const { overdue, today: dueToday } = groupOverdueVsToday(candidates, new Date());
    const next: TodaySection[] = [];
    const sortedOverdue = sortTodayTasks(overdue, "overdue", filters.sortKeys);
    const sortedDueToday = sortTodayTasks(dueToday, "today", filters.sortKeys);
    if (sortedOverdue.length > 0) {
      next.push({
        iso: OVERDUE_ISO,
        title: formatCopy(t("mobile.filters.overdueCount"), {
          count: sortedOverdue.length,
        }),
        bucket: "overdue",
        data: sortedOverdue,
      });
    }
    // Keep the Today section whenever the tab has any tasks (even with nothing
    // due today) so an overdue task can be dragged into it. When the tab is
    // entirely empty, drop it and let the empty state show instead.
    if (sortedDueToday.length > 0 || sortedOverdue.length > 0) {
      next.push({
        iso: TODAY_ISO,
        title: t("common.today"),
        bucket: "today",
        data: sortedDueToday,
      });
    }
    return next;
  }, [allTasks, pendingId, filters, projectsById, sectionsById, t]);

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
          <TodaySectionHeader
            isOverdue={section.iso === OVERDUE_ISO}
            title={section.title}
          />
        ),
      });
      for (const task of section.data) {
        items.push({
          type: "task",
          key: task.id,
          sectionKey: section.iso,
          task,
        });
      }
    }
    return items;
  }, [sections]);

  const onReorderTask = useCallback(
    (context: FlatReorderContext): FlatReorderWrite | null => {
      const bucket: TodayBucket =
        context.targetSectionKey === OVERDUE_ISO ? "overdue" : "today";
      // Crossing buckets re-dates the task to reclassify it: end of yesterday
      // makes it overdue, end of today makes it due-today. Reordering within a
      // bucket keeps the real due date.
      return sectionReorderWrite(
        context,
        `${taskOrderScope.today()}:${bucket}`,
        () => (bucket === "overdue" ? new Date(today.getTime() - 1) : endOfDay(today)),
      );
    },
    [today],
  );

  if (isLoading) {
    return (
      <View className="flex-1 bg-background">
        <FilterableListHeader
          title={t("common.today")}
          filters={filters}
          projects={projects}
          sections={allSections}
          onFiltersChange={setFilters}
        />
        <View className="flex-1" />
      </View>
    );
  }

  const emptyComponent = (
    <View className={EMPTY_STATE_LIST_CONTAINER_CLASS}>
      <EmptyState
        icon={CalendarCheck}
        title={
          contentFiltered
            ? t("mobile.filters.noMatchesToday")
            : t("mobile.filters.nothingToday")
        }
        description={
          contentFiltered
            ? t("mobile.filters.noMatchesTodayDescription")
            : t("mobile.filters.nothingTodayDescription")
        }
      />
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <FilterableListHeader
        title={t("common.today")}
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
          empty={emptyComponent}
          refreshing={listRefresh.refreshing}
          onRefresh={listRefresh.onRefresh}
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
          keyExtractor={(item) => item.id}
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
          ListEmptyComponent={emptyComponent}
          renderSectionHeader={({ section }) => (
            <TodaySectionHeader
              isOverdue={section.iso === OVERDUE_ISO}
              title={section.title}
            />
          )}
          renderItem={renderTaskItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerClassName="pb-8 flex-grow"
        />
      )}

      {pendingId && (
        <UndoToast message={t("mobile.undo.taskDeleted")} onUndo={undo} />
      )}
    </View>
  );
}
