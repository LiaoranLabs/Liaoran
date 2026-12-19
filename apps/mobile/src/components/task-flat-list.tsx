import { useSpaceSnapshot } from "../stores/space-store";
import {
  getSectionFilterProjectId,
  hasTaskSort,
  sortTasksByKeys,
  sortTasksByManualOrder,
  type Task,
} from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { buildTaskStatusPatch } from "@liaoran/shared/util/task-status-patch";
import { type LucideIcon } from "lucide-react-native";
import { useCallback, useMemo } from "react";
import { FlatList, Platform, View, type ListRenderItem } from "react-native";
import { isDefaultFilters, matchesAllFilters } from "../lib/task-filters";
import { useFilters } from "../stores/filter-store";
import { DraggableTaskList } from "./draggable-task-list";
import { EMPTY_STATE_LIST_CONTAINER_CLASS, EmptyState } from "./empty-state";
import {
  FilterableListHeader,
  FilterableListSearchRow,
} from "./filterable-list-header";
import { TaskListRow } from "./reorderable-task-common";
import {
  TASK_LIST_CONTENT_STYLE,
  filtersForDefaultCheck,
  filtersForMatching,
  taskOrderScopeForList,
  taskSwipeHandlers,
} from "./task-list-common";
import { TaskRow } from "./task-row";
import { TaskStatusNotice } from "./task-status-notice";
import { UndoToast } from "./undo-toast";
import { useHiddenSearchRowList } from "../lib/use-hidden-search-row-list";
import { useAgents } from "../lib/use-agents";
import { useTaskListRefresh } from "../lib/use-task-list-refresh";
import { useUndoableDelete } from "../lib/use-undoable-delete";
import { useI18n } from "../lib/i18n";
import { useAllSections, useSections } from "../hooks/use-sections";
import { useTaskStatusChange } from "../hooks/use-task-status-change";

type IncludeTask = (task: Task) => boolean;

interface TaskFlatListProps {
  filterKey: string;
  title: string;
  icon: LucideIcon;
  emptyTitle: string;
  emptyDescription: string;
  filteredEmptyTitle: string;
  filteredEmptyDescription: string;
  includeTask?: IncludeTask;
  showStatusFilter?: boolean;
}

const includeEveryTask: IncludeTask = () => true;
const EMPTY_SECTIONS: never[] = [];

export function TaskFlatList({
  filterKey,
  title,
  icon,
  emptyTitle,
  emptyDescription,
  filteredEmptyTitle,
  filteredEmptyDescription,
  includeTask = includeEveryTask,
  showStatusFilter = true,
}: TaskFlatListProps) {
  const { t } = useI18n();
  const { notice, updateStatus } = useTaskStatusChange();
  const snapshot = useSpaceSnapshot();
  const currentUserId =
    snapshot.space?.kind === "organization"
      ? (snapshot.userId ?? undefined)
      : undefined;
  const [filters, setFilters] = useFilters(filterKey);
  const listRefresh = useTaskListRefresh();
  const hiddenSearchRowList = useHiddenSearchRowList<FlatList<Task>>(
    filters.search.length > 0,
  );
  const { data: allTasks } = useTasks({ kind: "all", includeArchived: true });
  const { data: agents } = useAgents();
  const { data: projects = [] } = useProjects(true);
  const sectionFilterProjectId = getSectionFilterProjectId(filters.projectIds);
  const { data: filterSectionsData } = useSections(sectionFilterProjectId, {
    includeArchived: true,
  });
  const filterSections = filterSectionsData ?? EMPTY_SECTIONS;
  const { data: searchSectionsData } = useAllSections({
    includeArchived: true,
  });
  const searchSections = searchSectionsData ?? EMPTY_SECTIONS;
  const projectsById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );
  const sectionsById = useMemo(
    () => new Map(searchSections.map((section) => [section.id, section])),
    [searchSections],
  );

  const { pendingId, queue, undo } = useUndoableDelete();
  const matchFilters = useMemo(
    () => filtersForMatching(filters, showStatusFilter),
    [filters, showStatusFilter],
  );
  const contentFiltered = !isDefaultFilters({
    ...filtersForDefaultCheck(filters, showStatusFilter),
    sortKeys: [],
  });
  const isLoading = allTasks === undefined;

  const visibleTasks = useMemo(() => {
    if (!allTasks) return [];
    const filtered = allTasks.filter((task) => {
      if (task.id === pendingId) return false;
      if (!includeTask(task)) return false;
      return matchesAllFilters(task, matchFilters, {
        agents,
        currentUserId,
        projectsById,
        sectionsById,
      });
    });
    if (hasTaskSort(filters.sortKeys)) {
      return sortTasksByKeys(filtered, filters.sortKeys);
    }
    return sortTasksByManualOrder(
      filtered,
      taskOrderScopeForList(filters, showStatusFilter),
    );
  }, [
    allTasks,
    agents,
    currentUserId,
    filters,
    includeTask,
    matchFilters,
    pendingId,
    projectsById,
    sectionsById,
    showStatusFilter,
  ]);

  const taskWouldRemainVisible = useCallback(
    (item: Task, status: Task["status"]): boolean => {
      const next = { ...item, ...buildTaskStatusPatch(item, status) };
      return (
        includeTask(next) &&
        matchesAllFilters(next, matchFilters, {
          agents,
          currentUserId,
          projectsById,
          sectionsById,
        })
      );
    },
    [
      agents,
      currentUserId,
      includeTask,
      matchFilters,
      projectsById,
      sectionsById,
    ],
  );

  const renderTaskRow = useCallback(
    (item: Task, onLongPress?: () => void) => (
      <TaskRow
        task={item}
        onLongPress={onLongPress}
        animateCompleteExit={!taskWouldRemainVisible(item, "done")}
        animateUncompleteExit={!taskWouldRemainVisible(item, "inbox")}
        animateArchiveExit={!taskWouldRemainVisible(item, "archived")}
        animateDeleteExit
        {...taskSwipeHandlers(item, queue, updateStatus)}
      />
    ),
    [queue, taskWouldRemainVisible, updateStatus],
  );
  const renderTaskItem = useCallback<ListRenderItem<Task>>(
    ({ item, index }) => (
      <TaskListRow first={index === 0} last={index === visibleTasks.length - 1}>
        {renderTaskRow(item)}
      </TaskListRow>
    ),
    [renderTaskRow, visibleTasks.length],
  );

  const canReorder = Platform.OS !== "web" && !hasTaskSort(filters.sortKeys);

  if (isLoading) {
    return (
      <View className="flex-1 bg-background">
        <FilterableListHeader
          title={title}
          filters={filters}
          projects={projects}
          sections={filterSections}
          showStatusFilter={showStatusFilter}
          onFiltersChange={setFilters}
        />
        <View className="flex-1" />
      </View>
    );
  }

  const emptyComponent = (
    <View className={EMPTY_STATE_LIST_CONTAINER_CLASS}>
      <EmptyState
        icon={icon}
        title={contentFiltered ? filteredEmptyTitle : emptyTitle}
        description={
          contentFiltered ? filteredEmptyDescription : emptyDescription
        }
      />
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <FilterableListHeader
        title={title}
        filters={filters}
        projects={projects}
        sections={filterSections}
        showStatusFilter={showStatusFilter}
        onFiltersChange={setFilters}
      />
      {canReorder ? (
        <DraggableTaskList
          tasks={visibleTasks}
          orderScope={taskOrderScopeForList(filters, showStatusFilter)}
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
          hiddenSearchRow={hiddenSearchRowList}
        />
      ) : (
        <FlatList
          ref={hiddenSearchRowList.ref}
          className="flex-1"
          data={visibleTasks}
          keyExtractor={(item) => item.id}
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
