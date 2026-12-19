import { useSpaceSnapshot } from "../../../src/stores/space-store";
import {
  getSectionFilterProjectId,
  groupOverdueVsToday,
  hasTaskSort,
  rescheduleDateForTodayBucket,
  sortTasksByManualOrder,
  sortTasksByKeys,
  todayBucketOrderScope,
  type Section,
  type Task,
  type TaskSortKey,
} from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { buildTaskStatusPatch } from "@liaoran/shared/util/task-status-patch";
import { CalendarCheck } from "lucide-react-native";
import { useCallback, useMemo } from "react";
import {
  FlatList,
  Platform,
  SectionList,
  Text,
  View,
  type SectionListRenderItem,
} from "react-native";
import {
  EMPTY_STATE_LIST_CONTAINER_CLASS,
  EmptyState,
} from "../../../src/components/empty-state";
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
import { TaskListSectionHeader } from "../../../src/components/task-list-section-header";
import { TaskRow } from "../../../src/components/task-row";
import { TaskStatusNotice } from "../../../src/components/task-status-notice";
import { Icon as UiIcon } from "../../../src/components/ui/icon";
import { UndoToast } from "../../../src/components/undo-toast";
import {
  isDefaultFilters,
  matchesAllFilters,
  matchesStatus,
} from "../../../src/lib/task-filters";
import { formatCopy } from "../../../src/lib/i18n-format";
import { useI18n } from "../../../src/lib/i18n";
import { cn } from "../../../src/lib/utils";
import { useHiddenSearchRowList } from "../../../src/lib/use-hidden-search-row-list";
import { useAgents } from "../../../src/lib/use-agents";
import { useUndoableDelete } from "../../../src/lib/use-undoable-delete";
import { useFilters } from "../../../src/stores/filter-store";
import { useTaskListRefresh } from "../../../src/lib/use-task-list-refresh";
import { useSections } from "../../../src/hooks/use-sections";
import { useTaskStatusChange } from "../../../src/hooks/use-task-status-change";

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
    : sortTasksByManualOrder(tasks, todayBucketOrderScope(bucket));
}

export default function Today() {
  const { t } = useI18n();
  const { notice, updateStatus } = useTaskStatusChange();
  const snapshot = useSpaceSnapshot();
  const currentUserId =
    snapshot.space?.kind === "organization"
      ? (snapshot.userId ?? undefined)
      : undefined;
  const [filters, setFilters] = useFilters(FILTER_KEY);
  const listRefresh = useTaskListRefresh();
  const hiddenSearchRowList = useHiddenSearchRowList<
    SectionList<Task, TodaySection> | FlatList<FlatReorderItem>
  >(filters.search.length > 0);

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

  const { pendingId, queue, undo } = useUndoableDelete();

  const contentFiltered = !isDefaultFilters({ ...filters, sortKeys: [] });
  const isLoading = allTasks === undefined;

  const renderTaskRow = useCallback(
    (item: Task, onLongPress?: () => void) => {
      const completed = { ...item, ...buildTaskStatusPatch(item, "done") };
      const { overdue, today } = groupOverdueVsToday([completed], new Date());
      return (
        <TaskRow
          task={item}
          onLongPress={onLongPress}
          animateCompleteExit={
            !matchesStatus(completed, filters.statuses) ||
            (overdue.length === 0 && today.length === 0)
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
      );
    },
    [filters.statuses, queue, updateStatus],
  );
  const renderTaskItem = useCallback<SectionListRenderItem<Task, TodaySection>>(
    ({ item, index, section }) => (
      <TaskListRow first={index === 0} last={index === section.data.length - 1}>
        {renderTaskRow(item)}
      </TaskListRow>
    ),
    [renderTaskRow],
  );

  const sections = useMemo<TodaySection[]>(() => {
    if (!allTasks) return [];
    const candidates: Task[] = [];

    for (const task of allTasks) {
      if (task.id === pendingId) continue;
      if (
        !matchesAllFilters(task, filters, {
          agents,
          currentUserId,
          projectsById,
          sectionsById,
        })
      ) {
        continue;
      }
      candidates.push(task);
    }

    const { overdue, today: dueToday } = groupOverdueVsToday(
      candidates,
      new Date(),
    );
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

    if (sortedDueToday.length > 0 || sortedOverdue.length > 0) {
      next.push({
        iso: TODAY_ISO,
        title: t("common.today"),
        bucket: "today",
        data: sortedDueToday,
      });
    }
    return next;
  }, [
    agents,
    currentUserId,
    allTasks,
    pendingId,
    filters,
    projectsById,
    sectionsById,
    t,
  ]);

  const canReorder = Platform.OS !== "web" && !hasTaskSort(filters.sortKeys);

  const flatItems = useMemo<FlatReorderItem[]>(() => {
    const items: FlatReorderItem[] = [];
    for (const section of sections) {
      items.push({
        type: "header",
        key: `h:${section.iso}`,
        sectionKey: section.iso,
        element: (
          <TaskListSectionHeader
            overdue={section.iso === OVERDUE_ISO}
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

      return sectionReorderWrite(context, todayBucketOrderScope(bucket), () =>
        rescheduleDateForTodayBucket(bucket),
      );
    },
    [],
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
            <FilterableListSearchRow
              filters={filters}
              onFiltersChange={setFilters}
            />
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
          ListEmptyComponent={emptyComponent}
          renderSectionHeader={({ section }) => (
            <TaskListSectionHeader
              overdue={section.iso === OVERDUE_ISO}
              title={section.title}
            />
          )}
          renderItem={renderTaskItem}
        />
      )}

      <TaskStatusNotice notice={notice} />
      {pendingId && (
        <UndoToast message={t("mobile.undo.taskDeleted")} onUndo={undo} />
      )}
    </View>
  );
}
