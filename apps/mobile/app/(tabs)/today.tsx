import { startOfDay, type Task } from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { router } from "expo-router";
import { AlertTriangle, CalendarCheck } from "lucide-react-native";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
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
import { Icon as UiIcon } from "../../src/components/ui/icon";
import { UndoToast } from "../../src/components/undo-toast";
import {
  isDefaultFilters,
  matchesPriority,
  matchesProject,
  matchesSearch,
  matchesStatus,
  type ProjectFilterValue,
} from "../../src/lib/task-filters";
import { coerceTaskDate, taskDateTime } from "../../src/lib/task-dates";
import { formatCopy } from "../../src/lib/i18n-format";
import { useI18n } from "../../src/lib/i18n";
import { cn } from "../../src/lib/utils";
import { useProjectCycle } from "../../src/lib/use-project-cycle";
import { usePullToFilter } from "../../src/lib/use-pull-to-filter";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";
import { useFilters } from "../../src/stores/filter-store";

const FILTER_KEY = "today";
const OVERDUE_ISO = "__overdue__";
const TODAY_ISO = "__today__";

interface TodaySection {
  iso: string;
  title: string;
  data: Task[];
}

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

function todayTaskInstance(task: Task): Task | null {
  if (task.status === "someday") {
    const reviewAt = coerceTaskDate(task.reviewAt);
    if (!reviewAt) return null;
    return { ...task, reviewAt, dueDate: reviewAt };
  }

  const dueDate = coerceTaskDate(task.dueDate);
  if (!dueDate) return null;
  return { ...task, dueDate };
}

export default function Today() {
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
      const cutoff = endOfToday().getTime();
      const todayStart = startOfDay(new Date()).getTime();
      const overdue: Task[] = [];
      const dueToday: Task[] = [];

      for (const t of allTasks ?? []) {
        if (t.id === pendingId) continue;
        const task = todayTaskInstance(t);
        if (!task) continue;
        const dueTime = taskDateTime(task.dueDate);
        if (dueTime == null) continue;
        if (dueTime > cutoff) continue;
        if (!matchesProject(task, pageProject)) continue;
        if (!matchesStatus(task, filters.statuses)) continue;
        if (!matchesPriority(task, filters.priorities)) continue;
        if (!matchesSearch(task, filters.search)) continue;
        if (dueTime < todayStart) {
          overdue.push(task);
        } else {
          dueToday.push(task);
        }
      }

      const sections: TodaySection[] = [];
      if (overdue.length > 0) {
        sections.push({
          iso: OVERDUE_ISO,
          title: formatCopy(t("mobile.filters.overdueCount"), {
            count: overdue.length,
          }),
          data: overdue,
        });
      }
      if (dueToday.length > 0) {
        sections.push({
          iso: TODAY_ISO,
          title: t("common.today"),
          data: dueToday,
        });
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
          ListEmptyComponent={
            <View className="px-4 pt-4">
              <EmptyState
                icon={CalendarCheck}
                title={
                  filtered
                    ? t("mobile.filters.noMatchesToday")
                    : t("mobile.filters.nothingToday")
                }
                description={
                  filtered
                    ? t("mobile.filters.noMatchesTodayDescription")
                    : t("mobile.filters.nothingTodayDescription")
                }
              />
            </View>
          }
          renderSectionHeader={({ section }) => {
            const isOverdue = section.iso === OVERDUE_ISO;
            return (
              <View
                className={cn(
                  "min-h-12 flex-row items-center border-b px-4 py-3",
                  isOverdue
                    ? "border-due-overdue-border bg-due-overdue"
                    : "border-border bg-card",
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
                      isOverdue
                        ? "text-due-overdue-foreground"
                        : "text-foreground",
                    )}
                    numberOfLines={1}
                  >
                    {section.title}
                  </Text>
                </View>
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
    },
    [
      isLoading,
      allTasks,
      pendingId,
      filters.statuses,
      filters.priorities,
      filters.search,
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
        title={t("common.today")}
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
