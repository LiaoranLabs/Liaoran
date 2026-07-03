import { rescheduleDateForTodayBucket, type Task } from "@liaoran/shared";
import {
  DragDropProvider,
  useDroppable,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/react";
import { CollisionPriority } from "@dnd-kit/abstract";
import { move } from "@dnd-kit/helpers";
import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  DND_PROVIDER_PLUGINS,
  DROP_TARGET_HIGHLIGHT,
} from "@/components/projects/dnd";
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
  reorderTaskOrderWrite,
  sortTasksByManualOrder,
  taskOrderValue,
  todayBucketOrderScope,
} from "@/lib/task-order";
import { taskOrderScopeForFilters } from "@/lib/task-order-scopes";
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
    // `effective` is already the post-move order; land the task between its
    // new neighbors' effective keys (shared with mobile drag-to-reorder).
    const write = reorderTaskOrderWrite(effective, source.id, orderScope);
    if (!write) {
      setPreview(null);
      return;
    }
    // Keep the preview visible — the effect above clears it once the
    // optimistic state lands in `initial`.
    pendingRef.current = { taskId: write.taskId, orderNum: write.orderNum };
    updateTask.mutate({ taskId: write.taskId, ...write.patch });
  }

  return { effective, handleDragOver, handleDragEnd };
}

// The overdue/today groups share one DragDropProvider so a task can be dragged
// across the boundary, which reschedules it — matching the mobile Today list.
const OVERDUE_GROUP = "list-overdue";
const TODAY_GROUP = "list-today";
type TodayBucket = "overdue" | "today";

// A group-level drop zone keyed by the sortable group id so an empty section
// (e.g. Today with nothing due) still accepts a dropped task. Low priority so a
// card-on-card drop resolves to the precise insertion index first.
function TaskGroupDropZone({
  group,
  highlighted,
  children,
}: {
  group: string;
  highlighted?: boolean;
  children: React.ReactNode;
}) {
  const { ref, isDropTarget } = useDroppable({
    id: group,
    type: "task-group",
    accept: "task",
    collisionPriority: CollisionPriority.Low,
    data: { type: "task-group", group },
  });
  return (
    <div
      ref={ref}
      className={`flex min-h-10 flex-col gap-2 rounded-md transition-colors ${
        isDropTarget || highlighted ? DROP_TARGET_HIGHLIGHT : ""
      }`}
    >
      {children}
    </div>
  );
}

// Cross-section drag for the Today overdue/today buckets. Reorders within the
// target bucket's manual scope and re-dates the task when it crosses buckets —
// mirrors mobile Today's sectionReorderWrite + optimistic-preview settle.
function useOverdueTodayDrag(overdue: Task[], today: Task[]) {
  const updateTask = useUpdateTask();
  const [preview, setPreview] = useState<Record<string, Task[]> | null>(null);
  // The group under the pointer, so its whole section highlights while dragging.
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null);
  const pendingRef = useRef<{
    taskId: string;
    bucket: TodayBucket;
    orderNum: number | null;
  } | null>(null);
  const base = useMemo<Record<string, Task[]>>(
    () => ({ [OVERDUE_GROUP]: overdue, [TODAY_GROUP]: today }),
    [overdue, today],
  );
  const effective = preview ?? base;

  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    // Hold the preview until the task has reclassified into its target bucket's
    // live list (and, when we reordered, its scoped order matches what we wrote).
    const list = pending.bucket === "overdue" ? overdue : today;
    const task = list.find((t) => t.id === pending.taskId);
    if (!task) return;
    if (
      pending.orderNum != null &&
      taskOrderValue(task, todayBucketOrderScope(pending.bucket)) !==
        pending.orderNum
    ) {
      return;
    }
    pendingRef.current = null;
    setPreview(null);
  }, [overdue, today]);

  function sourceTaskData(event: DragOverEvent | DragEndEvent) {
    return event.operation.source?.data as
      | { type?: string; task?: Task; group?: string }
      | undefined;
  }

  function handleDragOver(event: DragOverEvent) {
    const sd = sourceTaskData(event);
    if (sd?.type !== "task" || !sd.task) return;
    const targetGroup = (
      event.operation.target?.data as { group?: string } | undefined
    )?.group;
    setHoveredGroup(
      targetGroup === OVERDUE_GROUP || targetGroup === TODAY_GROUP
        ? targetGroup
        : null,
    );
    // Preview the full move — including across the boundary — so the target
    // section opens a gap where the row will land.
    setPreview(move(base, event) as Record<string, Task[]>);
  }

  function handleDragEnd(event: DragEndEvent) {
    const sd = sourceTaskData(event);
    const source = sd?.task;
    setHoveredGroup(null);
    if (event.canceled || !source) {
      setPreview(null);
      return;
    }
    // Source bucket from the pre-move `base` (stable for the whole drag), not
    // the row's live group — the preview re-renders the row into the other
    // section, which would flip its group. Mirrors mobile's pre-move snapshot.
    const sourceBucket: TodayBucket = base[OVERDUE_GROUP].some(
      (t) => t.id === source.id,
    )
      ? "overdue"
      : "today";
    // Target bucket from the drop event's target data (the group of the card or
    // zone under the pointer) — the same reliable signal the calendar uses via
    // resolveTargetIso.
    const targetData = event.operation.target?.data as
      | { group?: string }
      | undefined;
    const targetBucket: TodayBucket =
      targetData?.group === OVERDUE_GROUP
        ? "overdue"
        : targetData?.group === TODAY_GROUP
          ? "today"
          : sourceBucket;
    const targetGroup = targetBucket === "overdue" ? OVERDUE_GROUP : TODAY_GROUP;
    const rescheduled = sourceBucket !== targetBucket;
    // move() from the live base gives the position within the target group.
    const moved = move(base, event) as Record<string, Task[]>;
    const scope = todayBucketOrderScope(targetBucket);
    const write = reorderTaskOrderWrite(moved[targetGroup], source.id, scope);
    if (!write && !rescheduled) {
      setPreview(null);
      return;
    }
    setPreview(moved);
    pendingRef.current = {
      taskId: source.id,
      bucket: targetBucket,
      orderNum: write?.orderNum ?? null,
    };
    updateTask.mutate({
      taskId: source.id,
      ...(rescheduled
        ? { dueDate: rescheduleDateForTodayBucket(targetBucket) }
        : {}),
      ...(write?.patch ?? {}),
    });
  }

  return {
    overdue: effective[OVERDUE_GROUP],
    today: effective[TODAY_GROUP],
    hoveredGroup,
    handleDragOver,
    handleDragEnd,
  };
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
    const orderedOverdue = sortTasksByManualOrder(
      overdue,
      todayBucketOrderScope("overdue"),
    );
    // "today" shares the calendar's today-column order (todayBucketOrderScope).
    const orderedToday = sortTasksByManualOrder(
      today,
      todayBucketOrderScope("today"),
    );
    return {
      overdue: sortActive
        ? sortTasksByKeys(orderedOverdue, sortKeys)
        : orderedOverdue,
      today: sortActive ? sortTasksByKeys(orderedToday, sortKeys) : orderedToday,
    };
  }, [filtered, groupBy, sortActive, sortKeys]);
  const groupedDnd = useOverdueTodayDrag(
    grouped?.overdue ?? [],
    grouped?.today ?? [],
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
    const overdueSorted = groupedDnd.overdue;
    const todaySorted = groupedDnd.today;
    return (
      <DragDropProvider
        plugins={DND_PROVIDER_PLUGINS}
        onDragOver={groupedDnd.handleDragOver}
        onDragEnd={groupedDnd.handleDragEnd}
      >
        <div className="flex flex-col gap-6">
          {overdueSorted.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-medium text-priority-urgent">
                {t("today.overdue")}{" "}
                <span className="text-xs text-muted-foreground">
                  ({overdueSorted.length})
                </span>
              </h2>
              <TaskGroupDropZone
                group={OVERDUE_GROUP}
                highlighted={groupedDnd.hoveredGroup === OVERDUE_GROUP}
              >
                {overdueSorted.map((task, i) => (
                  <SortableTaskItem
                    key={task.id}
                    task={task}
                    index={i}
                    group={OVERDUE_GROUP}
                    surface={taskSurface}
                    dragDisabled={sortActive}
                  />
                ))}
              </TaskGroupDropZone>
            </section>
          )}
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">
              {t("today.today")}{" "}
              <span className="text-xs text-muted-foreground">
                ({todaySorted.length})
              </span>
            </h2>
            <TaskGroupDropZone
              group={TODAY_GROUP}
              highlighted={groupedDnd.hoveredGroup === TODAY_GROUP}
            >
              {todaySorted.map((task, i) => (
                <SortableTaskItem
                  key={task.id}
                  task={task}
                  index={i}
                  group={TODAY_GROUP}
                  surface={taskSurface}
                  dragDisabled={sortActive}
                />
              ))}
            </TaskGroupDropZone>
          </section>
        </div>
      </DragDropProvider>
    );
  }
  const sorted = flatDnd.effective;
  return (
    <DragDropProvider
      plugins={DND_PROVIDER_PLUGINS}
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
    orderScope ?? taskOrderScopeForFilters(filters.user.projectIds);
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
