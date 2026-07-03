import {
  getSectionFilterProjectId,
  hasTaskSort,
  deleteLocalTask,
  sortTasksByKeys,
  sortTasksByManualOrder,
  updateLocalTask,
  type Task,
} from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { type LucideIcon } from "lucide-react-native";
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo } from "react";
import { FlatList, View, type ListRenderItem } from "react-native";
import { localFirstClient } from "../lib/local-first";
import { isDefaultFilters, matchesAllFilters } from "../lib/task-filters";
import { useFilters } from "../stores/filter-store";
import {
  EMPTY_STATE_LIST_CONTAINER_CLASS,
  EmptyState,
} from "./empty-state";
import {
  FilterableListHeader,
  FilterableListSearchRow,
} from "./filterable-list-header";
import {
  filtersForDefaultCheck,
  filtersForMatching,
  taskOrderScopeForList,
} from "./task-list-common";
import { TaskRow } from "./task-row";
import { UndoToast } from "./undo-toast";
import { useHiddenSearchRowList } from "../lib/use-hidden-search-row-list";
import { useTaskListRefresh } from "../lib/use-task-list-refresh";
import { useUndoableDelete } from "../lib/use-undoable-delete";
import { useI18n } from "../lib/i18n";
import { useAllSections, useSections } from "../hooks/use-sections";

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
  /**
   * Force every row onto one manual-order scope, overriding the
   * status/project-derived scope. The Tasks tab passes
   * `taskOrderScope.filterState()` so its order_nums share web's `filters` key.
   */
  orderScope?: string;
}

const includeEveryTask: IncludeTask = () => true;
const EMPTY_SECTIONS: never[] = [];

// Flat task list (single FlatList, no project grouping). Filtering and the
// manual-order scope live in task-list-common so a task's order is stored
// under the same key across the Inbox and Tasks surfaces (and web).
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
  orderScope,
}: TaskFlatListProps) {
  const { t } = useI18n();
  const [filters, setFilters] = useFilters(filterKey);
  const listRefresh = useTaskListRefresh();
  const hiddenSearchRowList = useHiddenSearchRowList<FlatList<Task>>(
    filters.search.length > 0,
  );
  const { data: allTasks } = useTasks({ kind: "all", includeArchived: true });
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

  useFocusEffect(
    useCallback(() => () => {
      hiddenSearchRowList.forceHide();
    }, [hiddenSearchRowList.forceHide]),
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
        projectsById,
        sectionsById,
      });
    });
    if (hasTaskSort(filters.sortKeys)) {
      return sortTasksByKeys(filtered, filters.sortKeys);
    }
    return sortTasksByManualOrder(
      filtered,
      orderScope ?? taskOrderScopeForList(filters, showStatusFilter),
    );
  }, [
    allTasks,
    filters,
    includeTask,
    matchFilters,
    orderScope,
    pendingId,
    projectsById,
    sectionsById,
    showStatusFilter,
  ]);

  const taskWouldRemainVisible = useCallback(
    (item: Task, status: Task["status"]): boolean => {
      const next = { ...item, status };
      return (
        includeTask(next) &&
        matchesAllFilters(next, matchFilters, { projectsById, sectionsById })
      );
    },
    [includeTask, matchFilters, projectsById, sectionsById],
  );

  const renderTaskItem = useCallback<ListRenderItem<Task>>(
    ({ item }) => (
      <TaskRow
        task={item}
        animateCompleteExit={!taskWouldRemainVisible(item, "done")}
        animateUncompleteExit={!taskWouldRemainVisible(item, "inbox")}
        animateArchiveExit={!taskWouldRemainVisible(item, "archived")}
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
    [queue, taskWouldRemainVisible],
  );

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
      <FlatList
        ref={hiddenSearchRowList.ref}
        className="flex-1"
        data={visibleTasks}
        keyExtractor={(item) => item.id}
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
        renderItem={renderTaskItem}
        ItemSeparatorComponent={() => <View className="h-px bg-border mx-4" />}
        contentContainerClassName="pb-8 flex-grow"
      />

      {pendingId && (
        <UndoToast message={t("mobile.undo.taskDeleted")} onUndo={undo} />
      )}
    </View>
  );
}
