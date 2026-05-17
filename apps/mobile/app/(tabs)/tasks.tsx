import type { Project, Task } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import { router } from "expo-router";
import { Folder, Inbox, ListTodo } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  SectionList,
  Text,
  View,
} from "react-native";
import { projectsCollection } from "../../src/collections/projects";
import { tasksCollection } from "../../src/collections/tasks";
import { EmptyState } from "../../src/components/empty-state";
import { FilterableListHeader } from "../../src/components/filterable-list-header";
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import {
  isDefaultFilters,
  matchesAllFilters,
} from "../../src/lib/task-filters";
import { usePullToFilter } from "../../src/lib/use-pull-to-filter";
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

  const { data: allTasks } = useLiveQuery((q) =>
    q.from({ task: tasksCollection }),
  );
  const { data: projects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );

  const { pendingId, queue, undo } = useUndoableDelete();

  const sections = useMemo<ProjectSection[]>(() => {
    if (!allTasks) return [];
    const byProject = new Map<string | null, Task[]>();
    for (const t of allTasks) {
      if (t.id === pendingId) continue;
      if (!matchesAllFilters(t, filters)) continue;
      const key = t.projectId ?? null;
      const bucket = byProject.get(key) ?? [];
      bucket.push(t);
      byProject.set(key, bucket);
    }

    const sortedProjects = [...(projects ?? [])].sort((a, b) =>
      a.name.localeCompare(b.name),
    );

    const result: ProjectSection[] = [];
    // "No project" inbox-like bucket first so unassigned items don't
    // hide behind named project sections.
    const noProject = byProject.get(null);
    if (noProject?.length) result.push({ project: null, data: noProject });
    for (const p of sortedProjects) {
      const data = byProject.get(p.id);
      if (data?.length) result.push({ project: p, data });
    }
    return result;
  }, [allTasks, projects, pendingId, filters]);

  const filtered = !isDefaultFilters(filters);
  const isLoading = allTasks === undefined;
  const isEmpty = !isLoading && sections.length === 0;

  return (
    <View className="flex-1 bg-background">
      <FilterableListHeader
        title="Tasks"
        filters={filters}
        onOpenFilter={() => router.push(`/filter?tab=${FILTER_KEY}`)}
        projects={projects}
      />

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color="#5e6ad2" />
        </View>
      ) : isEmpty ? (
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
      ) : (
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
          renderItem={({ item }) => (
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
          )}
          ItemSeparatorComponent={() => (
            <View className="h-px bg-border mx-4" />
          )}
          contentContainerClassName="pb-8"
        />
      )}

      {pendingId && <UndoToast message="Task deleted" onUndo={undo} />}
    </View>
  );
}
