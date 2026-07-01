import {
  FILTER_NONE_ID,
  getSectionFilterProjectId,
  hasTaskSort,
  deleteLocalTask,
  sortTasksByKeys,
  sortTasksByManualOrder,
  taskOrderScope,
  updateLocalTask,
  type Project,
  type Section,
  type Task,
  type UserTaskFilterState,
} from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { Folder, FolderX, type LucideIcon } from "lucide-react-native";
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo } from "react";
import {
  SectionList,
  Text,
  View,
  type ListRenderItem,
} from "react-native";
import { localFirstClient } from "../lib/local-first";
import {
  DEFAULT_OPEN_STATUSES,
  isDefaultFilters,
  matchesAllFilters,
  type TaskFilters,
} from "../lib/task-filters";
import { useFilters } from "../stores/filter-store";
import {
  EMPTY_STATE_LIST_CONTAINER_CLASS,
  EmptyState,
} from "./empty-state";
import {
  FilterableListHeader,
  FilterableListSearchRow,
} from "./filterable-list-header";
import { TaskRow } from "./task-row";
import { UndoToast } from "./undo-toast";
import { useHiddenSearchRowList } from "../lib/use-hidden-search-row-list";
import { useTaskListRefresh } from "../lib/use-task-list-refresh";
import { useUndoableDelete } from "../lib/use-undoable-delete";
import { useI18n } from "../lib/i18n";
import { useAllSections, useSections } from "../hooks/use-sections";

interface ProjectSection {
  /** null = the unprojected bucket. */
  project: Project | null;
  data: Task[];
}

type IncludeTask = (task: Task) => boolean;

interface TaskProjectListScreenProps {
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
const EMPTY_SECTIONS: Section[] = [];

function filtersForDefaultCheck(
  filters: TaskFilters,
  showStatusFilter: boolean,
): TaskFilters {
  return showStatusFilter
    ? filters
    : { ...filters, statuses: DEFAULT_OPEN_STATUSES };
}

function filtersForMatching(
  filters: TaskFilters,
  showStatusFilter: boolean,
): TaskFilters {
  return showStatusFilter ? filters : { ...filters, statuses: [] };
}

function userOrderFilters(filters: TaskFilters): UserTaskFilterState {
  return {
    search: filters.search,
    statuses: filters.statuses,
    priorities: filters.priorities,
    projectIds: filters.projectIds,
    builtInFilterKey: null,
    labelName: null,
    contextName: null,
    labels: filters.labels,
    contexts: filters.contexts,
  };
}

function singleProjectScope(filters: TaskFilters): string | null {
  const [projectId] = filters.projectIds;
  if (
    filters.projectIds.length !== 1 ||
    projectId == null ||
    projectId === FILTER_NONE_ID
  ) {
    return null;
  }
  return taskOrderScope.projectList(projectId);
}

function taskOrderScopeForList(
  filters: TaskFilters,
  showStatusFilter: boolean,
): string {
  const projectScope = singleProjectScope(filters);
  if (projectScope) return projectScope;
  if (!showStatusFilter) return taskOrderScope.status("inbox");
  const [status] = filters.statuses;
  if (filters.statuses.length === 1 && status) {
    return taskOrderScope.status(status);
  }
  return taskOrderScope.filterState(userOrderFilters(filters));
}

function taskOrderScopeForProjectBucket(
  project: Project | null,
  filters: TaskFilters,
  showStatusFilter: boolean,
): string {
  return project
    ? taskOrderScope.projectList(project.id)
    : taskOrderScopeForList(filters, showStatusFilter);
}

export function TaskProjectListScreen({
  filterKey,
  title,
  icon,
  emptyTitle,
  emptyDescription,
  filteredEmptyTitle,
  filteredEmptyDescription,
  includeTask = includeEveryTask,
  showStatusFilter = true,
}: TaskProjectListScreenProps) {
  const { t } = useI18n();
  const [filters, setFilters] = useFilters(filterKey);
  const listRefresh = useTaskListRefresh();
  const hiddenSearchRowList = useHiddenSearchRowList<
    SectionList<Task, ProjectSection>
  >(filters.search.length > 0);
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
  const groupByProject =
    !hasTaskSort(filters.sortKeys) && filters.projectIds.length !== 1;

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
      taskOrderScopeForList(filters, showStatusFilter),
    );
  }, [
    allTasks,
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
      const next = { ...item, status };
      return (
        includeTask(next) &&
        matchesAllFilters(next, matchFilters, { projectsById, sectionsById })
      );
    },
    [includeTask, matchFilters, projectsById, sectionsById],
  );

  const renderRow = useCallback(
    (item: Task) => (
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
  const renderTaskItem = useCallback<ListRenderItem<Task>>(
    ({ item }) => renderRow(item),
    [renderRow],
  );

  const listSections = useMemo<ProjectSection[]>(() => {
    if (!groupByProject) return [{ project: null, data: visibleTasks }];

    const byProject = new Map<string | null, Task[]>();
    for (const task of visibleTasks) {
      const key = task.projectId ?? null;
      const bucket = byProject.get(key) ?? [];
      bucket.push(task);
      byProject.set(key, bucket);
    }

    const sortedProjects = [...projects].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const nextSections: ProjectSection[] = [];
    const noProject = byProject.get(null);
    if (noProject?.length) {
      nextSections.push({
        project: null,
        data: sortTasksByManualOrder(
          noProject,
          taskOrderScopeForProjectBucket(null, filters, showStatusFilter),
        ),
      });
    }
    for (const project of sortedProjects) {
      const data = byProject.get(project.id);
      if (data?.length) {
        nextSections.push({
          project,
          data: sortTasksByManualOrder(
            data,
            taskOrderScopeForProjectBucket(project, filters, showStatusFilter),
          ),
        });
      }
    }
    return nextSections;
  }, [filters, groupByProject, projects, showStatusFilter, visibleTasks]);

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
      <SectionList
        ref={hiddenSearchRowList.ref}
        className="flex-1"
        sections={listSections}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={groupByProject}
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
        renderSectionHeader={
          groupByProject
            ? ({ section }) => {
                const project = section.project;
                const SectionIcon = project ? Folder : FolderX;
                return (
                  <View className="bg-background px-4 py-2 border-b border-border flex-row items-center gap-2">
                    <SectionIcon size={14} />
                    <Text className="text-muted-foreground text-xs uppercase tracking-wide flex-1">
                      {project?.name ?? t("mobile.project.noProject")}
                    </Text>
                    <Text className="text-muted-foreground text-xs">
                      {section.data.length}
                    </Text>
                  </View>
                );
              }
            : undefined
        }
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
