import type { Project, Task } from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { Folder, Inbox, ListTodo } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FlatList,
  SectionList,
  Text,
  View,
} from "react-native";
import { tasksCollection } from "../../src/collections/tasks";
import { EmptyState } from "../../src/components/empty-state";
import { FilterableListHeader } from "../../src/components/filterable-list-header";
import { PullToFilterSurface } from "../../src/components/pull-to-filter-surface";
import { TaskRow } from "../../src/components/task-row";
import { UndoToast } from "../../src/components/undo-toast";
import {
  isDefaultFilters,
  matchesAllFilters,
  matchesStatus,
  sortTasks,
} from "../../src/lib/task-filters";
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
  const [filters, setFilters] = useFilters(FILTER_KEY);
  const [searchVisible, setSearchVisible] = useState(false);

  const onRefresh = useCallback(async () => {
    await tasksCollection.utils.refetch();
  }, []);

  // Tasks tab keeps the whole local collection available; the inline
  // header filters narrow it at render time without a server query.
  const { data: allTasks } = useTasks({ kind: "all", includeArchived: true });
  const { data: projects = [] } = useProjects(true);

  const { pendingId, queue, undo } = useUndoableDelete();

  useEffect(() => {
    if (filters.search.length > 0) setSearchVisible(true);
  }, [filters.search]);

  const contentFiltered = !isDefaultFilters({ ...filters, sort: "default" });
  const isLoading = allTasks === undefined;

  const visibleTasks = useMemo(() => {
    if (!allTasks) return [];
    const filtered = allTasks.filter((task) => {
      if (task.id === pendingId) return false;
      return matchesAllFilters(task, filters);
    });
    return sortTasks(filtered, filters.sort);
  }, [allTasks, filters, pendingId]);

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

  if (isLoading) {
    return (
      <View className="flex-1 bg-background">
        <FilterableListHeader
          title={t("filters.section.tasks")}
          filters={filters}
          projects={projects}
          searchVisible={searchVisible}
          onFiltersChange={setFilters}
          onSearchVisibleChange={setSearchVisible}
        />
        <View className="flex-1" />
      </View>
    );
  }

  const emptyComponent = (
    <View className="px-4 pt-6">
      <EmptyState
        icon={ListTodo}
        title={
          contentFiltered
            ? t("mobile.filters.noMatches")
            : t("mobile.filters.noTasks")
        }
        description={
          contentFiltered
            ? t("mobile.filters.noMatchesDescription")
            : t("mobile.filters.noTasksDescription")
        }
      />
    </View>
  );

  const byProject = new Map<string | null, Task[]>();
  for (const task of visibleTasks) {
    const key = task.projectId ?? null;
    const bucket = byProject.get(key) ?? [];
    bucket.push(task);
    byProject.set(key, bucket);
  }
  const sortedProjects = [...(projects ?? [])].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const sections: ProjectSection[] = [];
  const noProject = byProject.get(null);
  if (noProject?.length) sections.push({ project: null, data: noProject });
  for (const project of sortedProjects) {
    const data = byProject.get(project.id);
    if (data?.length) sections.push({ project, data });
  }

  return (
    <View className="flex-1 bg-background">
      <FilterableListHeader
        title={t("filters.section.tasks")}
        filters={filters}
        projects={projects}
        searchVisible={searchVisible}
        onFiltersChange={setFilters}
        onSearchVisibleChange={setSearchVisible}
      />
      <PullToFilterSurface
        onRefresh={onRefresh}
        onRevealSearch={() => setSearchVisible(true)}
      >
        {({ listProps }) =>
          filters.project === undefined ? (
            <SectionList
              className="flex-1"
              sections={sections}
              keyExtractor={(item) => item.id}
              stickySectionHeadersEnabled
              {...listProps}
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
          ) : (
            <FlatList
              className="flex-1"
              data={visibleTasks}
              keyExtractor={(item) => item.id}
              {...listProps}
              ListEmptyComponent={emptyComponent}
              renderItem={({ item }) => renderRow(item)}
              ItemSeparatorComponent={() => (
                <View className="h-px bg-border mx-4" />
              )}
              contentContainerClassName="pb-8 flex-grow"
            />
          )
        }
      </PullToFilterSurface>

      {pendingId && (
        <UndoToast message={t("mobile.undo.taskDeleted")} onUndo={undo} />
      )}
    </View>
  );
}
