import type { Project, Task } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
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
import { projectsCollection } from "../../src/collections/projects";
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
import { useStableArray } from "../../src/lib/use-stable-array";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";
import { useFilters } from "../../src/stores/filter-store";

const FILTER_KEY = "tasks";

interface ProjectSection {
  /** null = the "No project" bucket. */
  project: Project | null;
  data: Task[];
}

export default function Tasks() {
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

  const pullProps = usePullToFilter(FILTER_KEY, { onRefresh });

  const { data: rawTasks } = useLiveQuery((q) =>
    q.from({ task: tasksCollection }),
  );
  const { data: rawProjects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );
  // Reuse the previous array refs when content is unchanged — keeps
  // downstream memoization, the ProjectPager, and the per-page filter
  // pipeline from re-running on every collection emit. See
  // src/lib/use-stable-array.ts.
  const allTasks = useStableArray(rawTasks);
  const projects = useStableArray(rawProjects);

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
    [queue],
  );

  const renderPage = useCallback(
    (pageProject: ProjectFilterValue) => {
      if (isLoading) {
        return (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color="#5e6ad2" />
          </View>
        );
      }
      const tasks = (allTasks ?? []).filter((t) =>
        filterForPage(pageProject, t),
      );
      if (tasks.length === 0) {
        return (
          <View className="px-4 pt-6">
            <EmptyState
              icon={ListTodo}
              title={filtered ? "No matches" : "No tasks"}
              description={
                filtered
                  ? "Tap Filter to widen the criteria or Clear to reset."
                  : "Capture something with the + button. New items land here for triage."
              }
            />
          </View>
        );
      }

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
            {...pullProps}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => void onRefresh()}
                tintColor="#5e6ad2"
              />
            }
            renderSectionHeader={({ section }) => {
              const project = (section as unknown as ProjectSection).project;
              const Icon = project ? Folder : Inbox;
              return (
                <View className="bg-background px-4 py-2 border-b border-border flex-row items-center gap-2">
                  <Icon color="#8a8f98" size={14} />
                  <Text className="text-muted-foreground text-xs uppercase tracking-wide flex-1">
                    {project?.name ?? "No project"}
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
            contentContainerClassName="pb-8"
          />
        );
      }

      return (
        <FlatList
          className="flex-1"
          data={tasks}
          keyExtractor={(item) => item.id}
          {...pullProps}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void onRefresh()}
              tintColor="#5e6ad2"
            />
          }
          renderItem={({ item }) => renderRow(item)}
          ItemSeparatorComponent={() => (
            <View className="h-px bg-border mx-4" />
          )}
          contentContainerClassName="pb-8"
        />
      );
    },
    [
      isLoading,
      allTasks,
      projects,
      filterForPage,
      filtered,
      pullProps,
      refreshing,
      onRefresh,
      renderRow,
    ],
  );

  return (
    <View className="flex-1 bg-background">
      <FilterableListHeader
        title="Tasks"
        filters={filters}
        onOpenFilter={() => router.push(`/filter?tab=${FILTER_KEY}`)}
        projects={projects}
      />

      <ProjectPager
        projects={projects}
        currentProject={filters.project}
        onSelectProject={cycleProjectFilter}
        renderPage={renderPage}
      />

      {pendingId && <UndoToast message="Task deleted" onUndo={undo} />}
    </View>
  );
}
