import type { Project, Task } from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { router } from "expo-router";
import { Folder, Inbox, ListTodo } from "lucide-react-native";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  SectionList,
  Text,
  View,
} from "react-native";
import { tasksCollection } from "../../src/collections/tasks";
import { EmptyState } from "../../src/components/empty-state";
import { FilterableListHeader } from "../../src/components/filterable-list-header";
import { ProjectPager } from "../../src/components/project-pager";
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import {
  isDefaultFilters,
  matchesPriority,
  matchesProject,
  matchesSearch,
  matchesStatus,
  type ProjectFilterValue,
} from "../../src/lib/task-filters";
import { useProjectCycle } from "../../src/lib/use-project-cycle";
import { usePullToFilter } from "../../src/lib/use-pull-to-filter";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";
import { useI18n } from "../../src/lib/i18n";
import { useFilters } from "../../src/stores/filter-store";

const FILTER_KEY = "tasks";

interface ProjectSection {
  /** null = the unprojected bucket. */
  project: Project | null;
  data: Task[];
}

export default function Tasks() {
  const { t } = useI18n();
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
  const { listProps: pullListProps, onRefresh: onPullRefresh } =
    usePullToFilter(FILTER_KEY, { onRefresh });

  // Tasks tab shows every task (page filters narrow it down). The
  // original inline query had no filters — preserve that by setting
  // kind:"all" + includeArchived; matchesStatus / matchesProject /
  // matchesPriority then handle the rest at render time.
  const { data: allTasks } = useTasks({ kind: "all", includeArchived: true });
  const { data: projects = [] } = useProjects(true);

  const cycleProjectFilter = useProjectCycle(FILTER_KEY);

  const { pendingId, queue, undo } = useUndoableDelete();

  const filtered = !isDefaultFilters(filters);
  const isLoading = allTasks === undefined;

  // Applies the store filters except `project`, which the pager owns
  // per-page. Each page passes its own `pageProject` so swiping always
  // shows that page's tasks regardless of what `filters.project` says.
  const filterForPage = useCallback(
    (pageProject: ProjectFilterValue, task: Task): boolean => {
      if (task.id === pendingId) return false;
      if (!matchesProject(task, pageProject)) return false;
      return (
        matchesStatus(task, filters.statuses) &&
        matchesPriority(task, filters.priorities) &&
        matchesSearch(task, filters.search)
      );
    },
    [pendingId, filters.statuses, filters.priorities, filters.search],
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

  const renderPage = useCallback(
    (pageProject: ProjectFilterValue) => {
      if (isLoading) {
        return (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator />
          </View>
        );
      }
      const tasks = (allTasks ?? []).filter((t) =>
        filterForPage(pageProject, t),
      );

      // Empty state must live INSIDE the list (as ListEmptyComponent
      // with flex-grow) so RefreshControl can still trigger on empty
      // pages. flex-grow + py-2 makes the empty list fill the screen
      // so the user has somewhere to pull from.
      const emptyComponent = (
        <View className="px-4 pt-6">
          <EmptyState
            icon={ListTodo}
            title={
              filtered
                ? t("mobile.filters.noMatches")
                : t("mobile.filters.noTasks")
            }
            description={
              filtered
                ? t("mobile.filters.noMatchesDescription")
                : t("mobile.filters.noTasksDescription")
            }
          />
        </View>
      );

      // The "All" page keeps the project grouping so users can still
      // get a bird's-eye view across projects. Per-project pages are
      // a flat list — the page header already names the project, so a
      // section header would be redundant.
      if (pageProject === undefined) {
        const byProject = new Map<string | null, Task[]>();
        for (const t of tasks) {
          const key = t.projectId ?? null;
          const bucket = byProject.get(key) ?? [];
          bucket.push(t);
          byProject.set(key, bucket);
        }
        const sortedProjects = [...(projects ?? [])].sort((a, b) =>
          a.name.localeCompare(b.name),
        );
        const sections: ProjectSection[] = [];
        const noProject = byProject.get(null);
        if (noProject?.length) sections.push({ project: null, data: noProject });
        for (const p of sortedProjects) {
          const data = byProject.get(p.id);
          if (data?.length) sections.push({ project: p, data });
        }
        return (
          <SectionList
            className="flex-1"
            sections={sections}
            keyExtractor={(item) => item.id}
            stickySectionHeadersEnabled
            {...pullListProps}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onPullRefresh}
              />
            }
            ListEmptyComponent={emptyComponent}
            renderSectionHeader={({ section }) => {
              const project = (section as unknown as ProjectSection).project;
              const Icon = project ? Folder : Inbox;
              return (
                <View className="bg-background px-4 py-2 border-b border-border flex-row items-center gap-2">
                  <Icon size={14} />
                  <Text className="text-muted-foreground text-xs uppercase tracking-wide flex-1">
                    {project?.name ?? t("mobile.project.noProject")}
                  </Text>
                  <Text className="text-muted-foreground text-xs">
                    {section.data.length}
                  </Text>
                </View>
              );
            }}
            renderItem={({ item }) => renderRow(item)}
            ItemSeparatorComponent={() => (
              <View className="h-px bg-border mx-4" />
            )}
            contentContainerClassName="pb-8 flex-grow"
          />
        );
      }

      return (
        <FlatList
          className="flex-1"
          data={tasks}
          keyExtractor={(item) => item.id}
          {...pullListProps}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onPullRefresh}
            />
          }
          ListEmptyComponent={emptyComponent}
          renderItem={({ item }) => renderRow(item)}
          ItemSeparatorComponent={() => (
            <View className="h-px bg-border mx-4" />
          )}
          contentContainerClassName="pb-8 flex-grow"
        />
      );
    },
    [
      isLoading,
      allTasks,
      projects,
      filterForPage,
      filtered,
      t,
      pullListProps,
      refreshing,
      onPullRefresh,
      renderRow,
    ],
  );

  return (
    <View className="flex-1 bg-background">
      <FilterableListHeader
        title={t("filters.section.tasks")}
        filters={filters}
        onOpenFilter={() => router.push(`/filter?tab=${FILTER_KEY}`)}
        projects={projects}
      />

      <ProjectPager
        filterKey={FILTER_KEY}
        projects={projects}
        currentProject={filters.project}
        onSelectProject={cycleProjectFilter}
        renderPage={renderPage}
      />

      {pendingId && (
        <UndoToast message={t("mobile.undo.taskDeleted")} onUndo={undo} />
      )}
    </View>
  );
}
