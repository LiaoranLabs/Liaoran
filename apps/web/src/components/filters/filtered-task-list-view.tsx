import { getPositionBetween, type Task } from "@liaoran/shared";
import {
  DragDropProvider,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/react";
import { move } from "@dnd-kit/helpers";
import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { SortableTaskItem } from "@/components/sortable-task-item";
import { TaskSortMenu } from "@/components/task-sort-menu";
import { TaskDetailDialog } from "@/components/task-detail-dialog";
import { useUpdateTask } from "@/hooks/use-tasks";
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
import {
  keyedTasksByManualOrder,
  sortTasksByManualOrder,
  taskOrderPatch,
  taskOrderValue,
} from "@/lib/task-order";
import { taskOrderScope as taskOrderScopes } from "@/lib/task-order-scopes";
import {
  hasTaskSort,
  sortTasksByKeys,
  type TaskSortKey,
} from "@/lib/task-sort";
import { TaskFilterPanel, type TaskFilterChipRowConfig } from "./task-filter-panel";

export type GroupingKey = "overdueVsToday";

import type { TaskItemSurface } from "@/components/task-item";

export interface FilteredTaskListBodyProps {
  filtered: Task[];
  isLoading?: boolean;
  groupBy?: GroupingKey;
  emptyMessage?: React.ReactNode;
  /** Surface forwarded to each TaskItem so to-review can remap keys. */
  taskSurface?: TaskItemSurface;
  orderScope: string;
  sortKeys?: TaskSortKey[];
}

function useTaskDragHandlers(initial: Task[], orderScope: string) {
  const updateTask = useUpdateTask();
  const [preview, setPreview] = useState<Task[] | null>(null);
  // Pending optimistic write — we keep `preview` visible until the
  // dragged task's scoped order in `initial` matches what we just wrote.
  // This avoids the flicker where clearing the preview on drop renders
  // the pre-mutation order for one frame before the optimistic state
  // lands via the live query.
  const pendingRef = useRef<{ taskId: string; orderNum: number } | null>(null);
  const effective = preview ?? initial;

  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    const task = initial.find((t) => t.id === pending.taskId);
    if (task && taskOrderValue(task, orderScope) === pending.orderNum) {
      pendingRef.current = null;
      setPreview(null);
    }
  }, [initial, orderScope]);

  function handleDragOver(event: DragOverEvent) {
    const sd = event.operation.source?.data as
      | { type?: string; task?: Task; group?: string }
      | undefined;
    if (sd?.type !== "task" || !sd.task) return;
    // move() rewrites the array based on the current drag pointer; we
    // mirror the order locally so unmoved siblings shift visually.
    const next = move(effective, event) as Task[];
    setPreview(next);
  }

  function handleDragEnd(event: DragEndEvent) {
    const sd = event.operation.source?.data as
      | { type?: string; task?: Task; group?: string }
      | undefined;
    const source = sd?.task;
    if (event.canceled || !source) {
      setPreview(null);
      return;
    }
    const idx = effective.findIndex((t) => t.id === source.id);
    if (idx === -1) {
      setPreview(null);
      return;
    }
    // Compute neighbor SYNTHETIC keys (real scoped order, or date-derived
    // synthetic for unordered tasks) so the new order lands the task at the
    // right absolute position in this list without affecting other lists.
    const keyed = keyedTasksByManualOrder(effective, orderScope);
    const keyById = new Map<string, number>();
    for (const k of keyed) keyById.set(k.task.id, k.key);
    const before = effective[idx - 1];
    const after = effective[idx + 1];
    const beforeKey = before ? keyById.get(before.id) ?? null : null;
    const afterKey = after ? keyById.get(after.id) ?? null : null;
    const orderNum = getPositionBetween(beforeKey, afterKey);
    if (orderNum === taskOrderValue(source, orderScope)) {
      setPreview(null);
      return;
    }
    // Keep the preview visible — the effect above clears it once the
    // optimistic state lands in `initial`.
    pendingRef.current = { taskId: source.id, orderNum };
    updateTask.mutate({
      taskId: source.id,
      ...taskOrderPatch(source, orderScope, orderNum),
    });
  }

  return { effective, handleDragOver, handleDragEnd };
}

export function FilteredTaskListBody({
  filtered,
  isLoading,
  groupBy,
  emptyMessage,
  taskSurface,
  orderScope,
  sortKeys = [],
}: FilteredTaskListBodyProps) {
  const { t } = useI18n();
  const sortActive = hasTaskSort(sortKeys);

  const sortedFlat = useMemo(() => {
    if (groupBy) return [];
    const ordered = sortTasksByManualOrder(filtered, orderScope);
    return sortActive ? sortTasksByKeys(ordered, sortKeys) : ordered;
  }, [filtered, groupBy, orderScope, sortActive, sortKeys]);
  const flatDnd = useTaskDragHandlers(sortedFlat, orderScope);

  const grouped = useMemo(() => {
    if (groupBy !== "overdueVsToday") return null;
    const { overdue, today } = groupOverdueVsToday(filtered, new Date());
    const orderedOverdue = sortTasksByManualOrder(overdue, `${orderScope}:overdue`);
    const orderedToday = sortTasksByManualOrder(today, `${orderScope}:today`);
    return {
      overdue: sortActive
        ? sortTasksByKeys(orderedOverdue, sortKeys)
        : orderedOverdue,
      today: sortActive ? sortTasksByKeys(orderedToday, sortKeys) : orderedToday,
    };
  }, [filtered, groupBy, orderScope, sortActive, sortKeys]);
  const overdueDnd = useTaskDragHandlers(
    grouped?.overdue ?? [],
    `${orderScope}:overdue`,
  );
  const todayDnd = useTaskDragHandlers(
    grouped?.today ?? [],
    `${orderScope}:today`,
  );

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
  if (grouped) {
    const overdueSorted = overdueDnd.effective;
    const todaySorted = todayDnd.effective;
    return (
      <div className="flex flex-col gap-6">
        {overdueSorted.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-medium text-priority-urgent">
              {t("today.overdue")}{" "}
              <span className="text-xs text-muted-foreground">
                ({overdueSorted.length})
              </span>
            </h2>
            <DragDropProvider
              onDragOver={overdueDnd.handleDragOver}
              onDragEnd={overdueDnd.handleDragEnd}
            >
              <div className="flex flex-col gap-2">
                {overdueSorted.map((task, i) => (
                  <SortableTaskItem
                    key={task.id}
                    task={task}
                    index={i}
                    group="list-overdue"
                    surface={taskSurface}
                    dragDisabled={sortActive}
                  />
                ))}
              </div>
            </DragDropProvider>
          </section>
        )}
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium">
            {t("today.today")}{" "}
            <span className="text-xs text-muted-foreground">
              ({todaySorted.length})
            </span>
          </h2>
          <DragDropProvider
            onDragOver={todayDnd.handleDragOver}
            onDragEnd={todayDnd.handleDragEnd}
          >
            <div className="flex flex-col gap-2">
              {todaySorted.map((task, i) => (
                <SortableTaskItem
                  key={task.id}
                  task={task}
                  index={i}
                  group="list-today"
                  surface={taskSurface}
                  dragDisabled={sortActive}
                />
              ))}
            </div>
          </DragDropProvider>
        </section>
      </div>
    );
  }
  const sorted = flatDnd.effective;
  return (
    <DragDropProvider
      onDragOver={flatDnd.handleDragOver}
      onDragEnd={flatDnd.handleDragEnd}
    >
      <div className="flex flex-col gap-2">
        {sorted.map((task, i) => (
          <SortableTaskItem
            key={task.id}
            task={task}
            index={i}
            group="list-flat"
            surface={taskSurface}
            dragDisabled={sortActive}
          />
        ))}
      </div>
    </DragDropProvider>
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
  orderScope,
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
  orderScope?: string;
}) {
  const { t } = useI18n();
  const [sortKeys, setSortKeys] = useState<TaskSortKey[]>([]);
  const resolvedOrderScope =
    orderScope ?? taskOrderScopes.filterState(filters.user);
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
        {taskSurface === "to-review" && (
          <p className="ml-7 font-mono text-[11px] text-muted-foreground">
            {t("filters.toReview.kbdHint")}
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
        searchAccessory={
          <TaskSortMenu value={sortKeys} onChange={setSortKeys} />
        }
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
          orderScope={resolvedOrderScope}
          sortKeys={sortKeys}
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
  orderScope?: string;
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
      orderScope={props.orderScope}
    />
  );
}
