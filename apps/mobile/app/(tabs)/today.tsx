import { sortTasksByKeys, startOfDay, type Task } from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { AlertTriangle, CalendarCheck } from "lucide-react-native";
import { useCallback, useMemo } from "react";
import {
  RefreshControl,
  SectionList,
  Text,
  View,
  type ListRenderItem,
} from "react-native";
import { tasksCollection } from "../../src/collections/tasks";
import {
  EMPTY_STATE_LIST_CONTAINER_CLASS,
  EmptyState,
} from "../../src/components/empty-state";
import { FilterableListHeader } from "../../src/components/filterable-list-header";
import { TaskRow } from "../../src/components/task-row";
import { Icon as UiIcon } from "../../src/components/ui/icon";
import { UndoToast } from "../../src/components/undo-toast";
import {
  isDefaultFilters,
  isOverdueEligibleTask,
  matchesAllFilters,
  matchesStatus,
} from "../../src/lib/task-filters";
import { coerceTaskDate, taskDateTime } from "../../src/lib/task-dates";
import { formatCopy } from "../../src/lib/i18n-format";
import { useI18n } from "../../src/lib/i18n";
import { cn } from "../../src/lib/utils";
import { useUndoableDelete } from "../../src/lib/use-undoable-delete";
import { useFilters } from "../../src/stores/filter-store";
import { useHeaderSearchReveal } from "../../src/lib/use-header-search-reveal";
import { useTaskListRefresh } from "../../src/lib/use-task-list-refresh";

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
  const [filters, setFilters] = useFilters(FILTER_KEY);
  const searchReveal = useHeaderSearchReveal({
    searchActive: filters.search.length > 0,
  });
  const listRefresh = useTaskListRefresh();
  const refreshControl = useMemo(
    () =>
      searchReveal.refreshEnabled ? (
        <RefreshControl
          refreshing={listRefresh.refreshing}
          onRefresh={listRefresh.onRefresh}
        />
      ) : undefined,
    [
      listRefresh.onRefresh,
      listRefresh.refreshing,
      searchReveal.refreshEnabled,
    ],
  );

  // Today aggregates across kinds + statuses (e.g. someday review-at,
  // done items still in window). Match the original inline query that
  // pulled the whole tasks collection by passing kind:"all" +
  // includeArchived; the inline header filters narrow it locally.
  const { data: allTasks } = useTasks({ kind: "all", includeArchived: true });
  const { data: projects = [] } = useProjects(true);
  const projectsById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );

  const { pendingId, queue, undo } = useUndoableDelete();

  const contentFiltered = !isDefaultFilters({ ...filters, sortKeys: [] });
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
  const renderTaskItem = useCallback<ListRenderItem<Task>>(
    ({ item }) => renderRow(item),
    [renderRow],
  );

  const sections = useMemo<TodaySection[]>(() => {
    if (!allTasks) return [];
    const cutoff = endOfToday().getTime();
    const todayStart = startOfDay(new Date()).getTime();
    const overdue: Task[] = [];
    const dueToday: Task[] = [];

    for (const t of allTasks) {
      if (t.id === pendingId) continue;
      const task = todayTaskInstance(t);
      if (!task) continue;
      const dueTime = taskDateTime(task.dueDate);
      if (dueTime == null) continue;
      if (dueTime > cutoff) continue;
      if (!matchesAllFilters(task, filters, { projectsById })) continue;
      if (dueTime < todayStart) {
        if (isOverdueEligibleTask(task)) overdue.push(task);
      } else {
        dueToday.push(task);
      }
    }

    const next: TodaySection[] = [];
    const sortedOverdue = sortTasksByKeys(overdue, filters.sortKeys);
    const sortedDueToday = sortTasksByKeys(dueToday, filters.sortKeys);
    if (sortedOverdue.length > 0) {
      next.push({
        iso: OVERDUE_ISO,
        title: formatCopy(t("mobile.filters.overdueCount"), {
          count: sortedOverdue.length,
        }),
        data: sortedOverdue,
      });
    }
    if (sortedDueToday.length > 0) {
      next.push({
        iso: TODAY_ISO,
        title: t("common.today"),
        data: sortedDueToday,
      });
    }
    return next;
  }, [allTasks, pendingId, filters, projectsById, t]);

  if (isLoading) {
    return (
      <View className="flex-1 bg-background">
        <FilterableListHeader
          title={t("common.today")}
          filters={filters}
          projects={projects}
          searchRevealProgress={searchReveal.progress}
          onFiltersChange={setFilters}
          onSearchOpenChange={searchReveal.setOpen}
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
        searchRevealProgress={searchReveal.progress}
        onFiltersChange={setFilters}
        onSearchOpenChange={searchReveal.setOpen}
      />
      <View className="flex-1" {...searchReveal.panHandlers}>
        <SectionList
          className="flex-1"
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled
          {...searchReveal.listProps}
          refreshControl={refreshControl}
          ListEmptyComponent={emptyComponent}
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
          renderItem={renderTaskItem}
          ItemSeparatorComponent={() => <View className="h-px bg-border mx-4" />}
          contentContainerClassName="pb-8 flex-grow"
        />
      </View>

      {pendingId && (
        <UndoToast message={t("mobile.undo.taskDeleted")} onUndo={undo} />
      )}
    </View>
  );
}
