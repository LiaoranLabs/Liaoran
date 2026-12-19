import {
  moveTaskToDate,
  rescheduleDateForTodayBucket,
  type Task,
} from "@liaoran/shared";

import {
  DragDropProvider,
  useDroppable,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/react";
import { CollisionPriority } from "@dnd-kit/abstract";
import { move } from "@dnd-kit/helpers";
import { ArrowLeft } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  DND_PROVIDER_PLUGINS,
  DROP_TARGET_HIGHLIGHT,
} from "@/components/projects/dnd";
import { SortableTaskItem } from "@/components/sortable-task-item";
import { TaskSortMenu } from "@/components/task-sort-menu";
import { useUpdateTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import {
  type FilterAxis,
  type LockedScope,
  type TaskFilterState,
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
import {
  TaskFilterPanel,
  type TaskFilterChipRowConfig,
} from "./task-filter-panel";

export type GroupingKey = "overdueVsToday";

import type { TaskItemSurface } from "@/components/task-item";

export interface FilteredTaskListBodyProps {
  filtered: Task[];
  isLoading?: boolean;
  groupBy?: GroupingKey;
  emptyMessage?: React.ReactNode;

  taskSurface?: TaskItemSurface;
  orderScope: string;
  sortKeys?: TaskSortKey[];
}

function useTaskDragHandlers(initial: Task[], orderScope: string) {
  const updateTask = useUpdateTask();
  const [preview, setPreview] = useState<Task[] | null>(null);

  const pendingRef = useRef<{ taskId: string; orderNum: number } | null>(null);
  const pending = pendingRef.current;
  const pendingSettled = pending
    ? initial.some(
        (task) =>
          task.id === pending.taskId &&
          taskOrderValue(task, orderScope) === pending.orderNum,
      )
    : false;
  if (pendingSettled) {
    pendingRef.current = null;
    if (preview) setPreview(null);
  }
  const effective = preview ?? initial;

  function handleDragOver(event: DragOverEvent) {
    const sd = event.operation.source?.data as
      { type?: string; task?: Task; group?: string } | undefined;
    if (sd?.type !== "task" || !sd.task) return;

    const next = move(effective, event) as Task[];
    setPreview(next);
  }

  function handleDragEnd(event: DragEndEvent) {
    const sd = event.operation.source?.data as
      { type?: string; task?: Task; group?: string } | undefined;
    const source = sd?.task;
    if (event.canceled || !source) {
      setPreview(null);
      return;
    }

    const write = reorderTaskOrderWrite(effective, source.id, orderScope);
    if (!write) {
      setPreview(null);
      return;
    }

    pendingRef.current = { taskId: write.taskId, orderNum: write.orderNum };
    updateTask.mutate({ taskId: write.taskId, ...write.patch });
  }

  return { effective, handleDragOver, handleDragEnd };
}

const OVERDUE_GROUP = "list-overdue";
const TODAY_GROUP = "list-today";
type TodayBucket = "overdue" | "today";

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
      className={`task-sheet min-h-10 transition-colors ${
        isDropTarget || highlighted ? DROP_TARGET_HIGHLIGHT : ""
      }`}
    >
      {children}
    </div>
  );
}

function useOverdueTodayDrag(overdue: Task[], today: Task[]) {
  const updateTask = useUpdateTask();
  const [preview, setPreview] = useState<Record<string, Task[]> | null>(null);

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
  const pending = pendingRef.current;
  const pendingList = pending
    ? pending.bucket === "overdue"
      ? overdue
      : today
    : [];
  const pendingTask = pending
    ? pendingList.find((task) => task.id === pending.taskId)
    : undefined;
  const pendingSettled =
    pending && pendingTask
      ? pending.orderNum == null ||
        taskOrderValue(pendingTask, todayBucketOrderScope(pending.bucket)) ===
          pending.orderNum
      : false;
  if (pendingSettled) {
    pendingRef.current = null;
    if (preview) setPreview(null);
  }
  const effective = preview ?? base;

  function sourceTaskData(event: DragOverEvent | DragEndEvent) {
    return event.operation.source?.data as
      { type?: string; task?: Task; group?: string } | undefined;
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

    const sourceBucket: TodayBucket = base[OVERDUE_GROUP].some(
      (t) => t.id === source.id,
    )
      ? "overdue"
      : "today";

    const targetData = event.operation.target?.data as
      { group?: string } | undefined;
    const targetBucket: TodayBucket =
      targetData?.group === OVERDUE_GROUP
        ? "overdue"
        : targetData?.group === TODAY_GROUP
          ? "today"
          : sourceBucket;
    const targetGroup =
      targetBucket === "overdue" ? OVERDUE_GROUP : TODAY_GROUP;
    const rescheduled = sourceBucket !== targetBucket;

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
        ? moveTaskToDate(source, rescheduleDateForTodayBucket(targetBucket))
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

    const orderedToday = sortTasksByManualOrder(
      today,
      todayBucketOrderScope("today"),
    );
    return {
      overdue: sortActive
        ? sortTasksByKeys(orderedOverdue, sortKeys)
        : orderedOverdue,
      today: sortActive
        ? sortTasksByKeys(orderedToday, sortKeys)
        : orderedToday,
    };
  }, [filtered, groupBy, sortActive, sortKeys]);
  const groupedDnd = useOverdueTodayDrag(
    grouped?.overdue ?? [],
    grouped?.today ?? [],
  );

  if (isLoading) {
    return (
      <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
    );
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
        <div className="flex flex-col gap-7">
          {overdueSorted.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <h2 className="text-[17px] leading-6 font-semibold text-priority-urgent">
                {t("today.overdue")}{" "}
                <span className="text-[13px] font-medium text-muted-foreground tabular-nums">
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
          <section className="flex flex-col gap-2.5">
            <h2 className="text-[17px] leading-6 font-semibold text-accent-foreground">
              {t("today.today")}{" "}
              <span className="text-[13px] font-medium text-muted-foreground tabular-nums">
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
      <div className="task-sheet">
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

export function FilteredTaskListShell({
  title,
  backTo,
  headerExtras,
  filters,
  isLoading,
  hiddenAxes,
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
  groupBy?: GroupingKey;
  emptyMessage?: React.ReactNode;
  beforeList?: React.ReactNode;
  chipRows?: TaskFilterChipRowConfig[];
  totalCount?: number;
  taskSurface?: TaskItemSurface;
  orderScope?: string;
}) {
  const { t } = useI18n();
  const sortKeys = filters.user.sortKeys;
  const setSortKeys = filters.setSortKeys;
  const resolvedOrderScope =
    orderScope ?? taskOrderScopeForFilters(filters.user.projectIds);
  return (
    <div className="task-page">
      <div className="task-page-heading flex flex-col gap-1">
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
          <div className="min-w-0 flex-1">
            <h1 className="task-page-title ink-underline truncate">{title}</h1>
          </div>
          {headerExtras}
        </div>
        {taskSurface === "to-review" && (
          <p className="ml-7 font-mono text-[11px] text-muted-foreground">
            {t("filters.toReview.kbdHint")}
          </p>
        )}
      </div>
      <TaskFilterPanel
        className="border-0 px-(--page-pad) py-0"
        filters={filters}
        hiddenAxes={hiddenAxes}
        projects={filters.projects}
        chipRows={chipRows}
        searchAccessory={
          <TaskSortMenu value={sortKeys} onChange={setSortKeys} />
        }
      />
      {beforeList}
      <div className="min-h-24 flex-1 overflow-y-auto px-(--page-pad) pt-6 pb-8">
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
    </div>
  );
}

export interface FilteredTaskListViewProps {
  pageKey: string;
  title: React.ReactNode;
  backTo?: string;
  headerExtras?: React.ReactNode;
  tasks: Task[];
  isLoading?: boolean;
  lockedScope?: LockedScope;
  hiddenAxes?: FilterAxis[];
  defaults?: Partial<TaskFilterState>;
  groupBy?: GroupingKey;
  emptyMessage?: React.ReactNode;
  beforeList?: React.ReactNode;
  chipRows?: TaskFilterChipRowConfig[];
  totalCount?: number;
  taskSurface?: TaskItemSurface;
  orderScope?: string;
}

export function FilteredTaskListView(props: FilteredTaskListViewProps) {
  const filters = useTaskFilters({
    pageKey: props.pageKey,
    tasks: props.tasks,
    lockedScope: props.lockedScope,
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
