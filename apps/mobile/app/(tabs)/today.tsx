import type { Task } from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { router } from "expo-router";
import { CalendarCheck } from "lucide-react-native";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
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
import { useFilters } from "../../src/stores/filter-store";
import { useThemeColors } from "../../src/styles/themes/use-theme-colors";

const FILTER_KEY = "today";

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

export default function Today() {

  const c = useThemeColors();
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

  // Today aggregates across kinds + statuses (e.g. someday review-at,
  // done items still in window). Match the original inline query that
  // pulled the whole tasks collection by passing kind:"all" +
  // includeArchived; the page-level filter chain (matchesStatus etc.)
  // already narrows to the visible set.
  const { data: allTasks } = useTasks({ kind: "all", includeArchived: true });
  const { data: projects = [] } = useProjects(true);

  const cycleProjectFilter = useProjectCycle(FILTER_KEY);

  const { pendingId, queue, undo } = useUndoableDelete();

  const filtered = !isDefaultFilters(filters);
  const isLoading = allTasks === undefined;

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
            <ActivityIndicator color={c.primary} />
          </View>
        );
      }
      const cutoff = endOfToday().getTime();
      const tasks = (allTasks ?? []).filter((t) => {
        if (t.id === pendingId) return false;
        if (t.dueDate == null) return false;
        if (t.dueDate.getTime() > cutoff) return false;
        if (!matchesProject(t, pageProject)) return false;
        return (
          matchesStatus(t, filters.statuses) &&
          matchesPriority(t, filters.priorities) &&
          matchesSearch(t, filters.search)
        );
      });
      return (
        <FlatList
          className="flex-1"
          data={tasks}
          keyExtractor={(t) => t.id}
          {...pullProps}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void onRefresh()}
              tintColor={c.primary}
            />
          }
          ListEmptyComponent={
            <View className="px-4 pt-4">
              <EmptyState
                icon={CalendarCheck}
                title={filtered ? "No matches today" : "Nothing on Today"}
                description={
                  filtered
                    ? "Tap Filter to widen the criteria or Clear to reset."
                    : "Tasks with a due date of today or earlier show up here. Add a due date from Task Detail."
                }
              />
            </View>
          }
          renderItem={({ item }) => renderRow(item)}
          ItemSeparatorComponent={() => (
            <View className="h-px bg-border mx-4" />
          )}
          contentContainerClassName="py-2 flex-grow"
        />
      );
    },
    [
      isLoading,
      allTasks,
      pendingId,
      filters.statuses,
      filters.priorities,
      filters.search,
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
        title="Today"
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

      {pendingId && <UndoToast message="Task deleted" onUndo={undo} />}
    </View>
  );
}
