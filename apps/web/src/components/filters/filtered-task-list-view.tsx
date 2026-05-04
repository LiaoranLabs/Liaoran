import type { Task } from "@liaoran/shared";
import { ArrowLeft } from "lucide-react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { TaskDetailDialog } from "@/components/task-detail-dialog";
import { TaskItem } from "@/components/task-item";
import { useI18n } from "@/lib/i18n";
import {
  type FilterAxis,
  type LockedScope,
  type UserFilterState,
  groupOverdueVsToday,
} from "@/lib/task-filters";
import {
  type UseTaskFiltersResult,
  useTaskFilters,
} from "@/hooks/use-task-filters";
import { sortTasksByDueOrCreatedDesc } from "@/lib/task-order";
import { TaskFilterPanel, type TaskFilterChipRowConfig } from "./task-filter-panel";

export type GroupingKey = "overdueVsToday";

import type { TaskItemSurface } from "@/components/task-item";

export interface FilteredTaskListBodyProps {
  filtered: Task[];
  isLoading?: boolean;
  groupBy?: GroupingKey;
  emptyMessage?: React.ReactNode;
  /** Surface forwarded to each TaskItem so coach-review can remap keys. */
  taskSurface?: TaskItemSurface;
}

export function FilteredTaskListBody({
  filtered,
  isLoading,
  groupBy,
  emptyMessage,
  taskSurface,
}: FilteredTaskListBodyProps) {
  const { t } = useI18n();
  if (isLoading) {
    return <div className="text-sm text-muted-foreground">{t("common.loading")}</div>;
  }
  if (filtered.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
        {emptyMessage ?? t("filters.empty")}
      </div>
    );
  }
  if (groupBy === "overdueVsToday") {
    const { overdue, today } = groupOverdueVsToday(filtered, new Date());
    const overdueSorted = sortTasksByDueOrCreatedDesc(overdue);
    const todaySorted = sortTasksByDueOrCreatedDesc(today);
    return (
      <div className="flex flex-col gap-6">
        {overdueSorted.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-medium text-red-400">
              {t("today.overdue")}{" "}
              <span className="text-xs text-muted-foreground">
                ({overdueSorted.length})
              </span>
            </h2>
            <div className="flex flex-col gap-2">
              {overdueSorted.map((task) => (
                <TaskItem key={task.id} task={task} surface={taskSurface} />
              ))}
            </div>
          </section>
        )}
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium">
            {t("today.today")}{" "}
            <span className="text-xs text-muted-foreground">
              ({todaySorted.length})
            </span>
          </h2>
          <div className="flex flex-col gap-2">
            {todaySorted.map((task) => (
              <TaskItem key={task.id} task={task} surface={taskSurface} />
            ))}
          </div>
        </section>
      </div>
    );
  }
  const sorted = sortTasksByDueOrCreatedDesc(filtered);
  return (
    <div className="flex flex-col gap-2">
      {sorted.map((task) => (
        <TaskItem key={task.id} task={task} surface={taskSurface} />
      ))}
    </div>
  );
}

/**
 * Controlled shell — the caller owns the filter controller (from
 * useTaskFilters). Use this when the page needs to drive state from
 * outside the toolbar (e.g. FiltersPage's chip rows in Task 11).
 */
export function FilteredTaskListShell({
  title,
  backTo,
  headerExtras,
  filters,
  isLoading,
  hiddenAxes,
  projects,
  groupBy,
  emptyMessage,
  beforeList,
  chipRows,
  totalCount,
  taskSurface,
}: {
  title: React.ReactNode;
  backTo?: string;
  headerExtras?: React.ReactNode;
  filters: UseTaskFiltersResult;
  isLoading?: boolean;
  hiddenAxes?: FilterAxis[];
  projects: Array<{ id: string; name: string }>;
  groupBy?: GroupingKey;
  emptyMessage?: React.ReactNode;
  beforeList?: React.ReactNode;
  chipRows?: TaskFilterChipRowConfig[];
  totalCount?: number;
  taskSurface?: TaskItemSurface;
}) {
  const { t } = useI18n();
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-1 border-b border-border px-6 py-4">
        <div className="flex items-center gap-3">
          {backTo && (
            <Link
              to={backTo}
              className="rounded-md p-1 text-muted-foreground hover:bg-accent/40 hover:text-foreground"
              aria-label={t("filters.title")}
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
          )}
          <h1 className="min-w-0 flex-1 truncate text-xl font-semibold">{title}</h1>
          {headerExtras}
        </div>
        {taskSurface === "coach-review" && (
          <p className="ml-7 font-mono text-[11px] text-muted-foreground">
            {t("filters.coachReview.kbdHint")}
          </p>
        )}
      </div>
      <TaskFilterPanel
        user={filters.user}
        setSearch={filters.setSearch}
        setStatuses={filters.setStatuses}
        setPriorities={filters.setPriorities}
        setProjectIds={filters.setProjectIds}
        isFiltered={filters.isFiltered}
        onClearAll={filters.clearAll}
        hiddenAxes={hiddenAxes}
        projects={projects}
        chipRows={chipRows}
      />
      {beforeList}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("filters.section.tasks")}
          <Badge variant="secondary">{totalCount ?? filters.filtered.length}</Badge>
        </div>
        <FilteredTaskListBody
          filtered={filters.filtered}
          isLoading={isLoading}
          groupBy={groupBy}
          emptyMessage={emptyMessage}
          taskSurface={taskSurface}
        />
      </div>
      <TaskDetailDialog />
    </div>
  );
}

export interface FilteredTaskListViewProps {
  title: React.ReactNode;
  backTo?: string;
  headerExtras?: React.ReactNode;
  tasks: Task[];
  isLoading?: boolean;
  lockedScope?: LockedScope;
  hiddenAxes?: FilterAxis[];
  defaults?: Partial<UserFilterState>;
  projects: Array<{ id: string; name: string }>;
  groupBy?: GroupingKey;
  emptyMessage?: React.ReactNode;
  beforeList?: React.ReactNode;
  chipRows?: TaskFilterChipRowConfig[];
  totalCount?: number;
  taskSurface?: TaskItemSurface;
}

/**
 * Convenience wrapper — owns the filter hook internally. Use this when
 * the page just needs the standard "filtered flat list" shape with a
 * locked scope and nothing more (Today, FilterDetail, LabelDetail).
 */
export function FilteredTaskListView(props: FilteredTaskListViewProps) {
  const filters = useTaskFilters({
    tasks: props.tasks,
    projects: props.projects,
    lockedScope: props.lockedScope,
    hiddenAxes: props.hiddenAxes,
    defaults: props.defaults,
  });
  return (
    <FilteredTaskListShell
      title={props.title}
      backTo={props.backTo}
      headerExtras={props.headerExtras}
      filters={filters}
      isLoading={props.isLoading}
      hiddenAxes={props.hiddenAxes}
      projects={props.projects}
      groupBy={props.groupBy}
      emptyMessage={props.emptyMessage}
      beforeList={props.beforeList}
      chipRows={props.chipRows}
      totalCount={props.totalCount}
      taskSurface={props.taskSurface}
    />
  );
}
