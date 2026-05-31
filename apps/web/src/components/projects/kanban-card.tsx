import type { Task, TaskStatus } from "@liaoran/shared";
import {
  KeyboardSensor,
  PointerActivationConstraints,
  PointerSensor,
} from "@dnd-kit/dom";
import { useSortable } from "@dnd-kit/react/sortable";
import { Bot, Calendar, Check, Loader2, RotateCw } from "lucide-react";
import { useMemo } from "react";
import { useActiveAgentTaskIds, useAgents } from "@/hooks/use-agents";
import { getLabelClasses, useTaskLabels } from "@/hooks/use-labels";
import { useUpdateTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { dueDateChipClasses, formatDueDate } from "@/lib/task-due";
import { isAwaitingReviewTask } from "@/lib/task-filter-defs";
import { EnergyChip, PriorityChip } from "@/lib/task-meta";
import {
  TASK_STATUS_CHIP_TONE,
  TASK_STATUS_ICON,
  TASK_STATUS_LABEL_KEYS,
} from "@/lib/task-status";
import { useUiStore } from "@/stores/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SORTABLE_PLUGINS } from "./dnd";

function parseJsonArray<T = unknown>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (typeof value !== "string" || value.length === 0) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const TASK_STATUS_OPTIONS: TaskStatus[] = [
  "inbox",
  "next",
  "waiting",
  "someday",
  "reference",
  "done",
  "archived",
];

const KANBAN_CHIP_SIZE_CLASS = "rounded border px-1.5 py-0.5 text-xs";

// The card body is itself the drag handle, so a plain mouse click on it
// would otherwise start a drag instead of opening the task detail. Require
// 5px of travel for a mouse press on the handle (so a click stays a click);
// every other case (touch/pen, presses off the handle) delegates to the
// library default, which keeps dnd-kit's touch-hold behavior intact. The
// typeof guard only satisfies the union type — the default is a function.
const KANBAN_CARD_SENSORS = [
  PointerSensor.configure({
    activationConstraints(event, source) {
      const target = event.target;
      const handle = source.handle;
      if (
        event.pointerType === "mouse" &&
        handle &&
        target instanceof Node &&
        (target === handle || handle.contains(target))
      ) {
        return [new PointerActivationConstraints.Distance({ value: 5 })];
      }

      const defaults = PointerSensor.defaults.activationConstraints;
      return typeof defaults === "function"
        ? defaults(event, source)
        : defaults;
    },
  }),
  KeyboardSensor,
];

function StatusOptionIcon({ status }: { status: TaskStatus }) {
  const Icon = TASK_STATUS_ICON[status];
  return (
    <span
      aria-hidden="true"
      className={`inline-flex size-5 shrink-0 items-center justify-center rounded border ${TASK_STATUS_CHIP_TONE[status]}`}
    >
      <Icon className="size-3" />
    </span>
  );
}

export function KanbanCard({
  task,
  index,
  columnId,
  dragDisabled,
}: {
  task: Task;
  index: number;
  columnId: string;
  dragDisabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const updateTask = useUpdateTask();
  const { data: agents = [] } = useAgents();
  const { data: activeAgentTaskIds } = useActiveAgentTaskIds();
  const activeRun = activeAgentTaskIds?.get(task.id) ?? null;
  const { data: labels = [] } = useTaskLabels(task.id);

  const { ref, handleRef, isDragging } = useSortable({
    id: task.id,
    index,
    type: "task",
    accept: "task",
    group: columnId,
    data: { type: "task", task, columnId },
    disabled: dragDisabled,
    sensors: KANBAN_CARD_SENSORS,
    plugins: SORTABLE_PLUGINS,
  });

  const contexts = useMemo(() => parseJsonArray<string>(task.contexts), [task.contexts]);
  const due =
    task.status === "someday"
      ? (task.reviewAt ?? task.dueDate ?? null)
      : (task.dueDate ?? null);
  // Closed tasks aren't "late" — finished/archived rows skip the
  // tiered tone (overdue/today/etc.) and read as muted.
  const isDone = task.status === "done";
  const isArchived = task.status === "archived";
  const closed = isDone || isArchived;
  const closedOpacityClass = isDone
    ? "opacity-70"
    : isArchived
      ? "opacity-60"
      : "";
  const dueChipClasses = closed
    ? "bg-muted text-muted-foreground"
    : dueDateChipClasses(due);
  const recurrence = task.recurrence;
  const assignee = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : null;
  // Same stripe contract as TaskItem in the list views: review
  // left edge when the row carries unreviewed agent edits. Uses
  // `border-l-review` so it overrides only the left side of
  // the card's default `border-border`.
  const awaitingReview = isAwaitingReviewTask(task);
  const reviewStripeClass = awaitingReview
    ? "border-l-2 border-l-review"
    : "";
  const status = task.status as TaskStatus;
  const statusLabelKey = TASK_STATUS_LABEL_KEYS[status];
  const statusTone = TASK_STATUS_CHIP_TONE[status];
  const hasTimeLine = !!due || !!recurrence;
  const hasPriorityEnergyLine =
    !!task.priority || !!task.energyLevel || hasTimeLine;
  const hasMetadataLine = labels.length > 0 || contexts.length > 0;

  return (
    <div
      ref={ref}
      className={`relative cursor-pointer rounded-md border border-border bg-background px-3 py-2 text-sm shadow-sm transition hover:bg-accent/40 ${reviewStripeClass} ${closedOpacityClass} ${
        isDragging ? "opacity-50" : ""
      }`}
    >
      <button
        ref={handleRef}
        type="button"
        aria-label={task.title}
        onClick={() => openTaskDetail(task.id)}
        className="absolute inset-0 z-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      />
      <div className="pointer-events-none relative z-10 min-w-0 break-words font-medium leading-tight">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className={`pointer-events-auto mr-1.5 inline-flex items-center whitespace-nowrap align-middle transition hover:ring-1 hover:ring-ring/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${KANBAN_CHIP_SIZE_CLASS} ${statusTone}`}
              >
                {statusLabelKey ? t(statusLabelKey) : status}
              </button>
            }
          />
          <DropdownMenuContent
            align="start"
            className="w-44"
            onClick={(e) => e.stopPropagation()}
          >
            {TASK_STATUS_OPTIONS.map((nextStatus) => {
              const nextLabelKey = TASK_STATUS_LABEL_KEYS[nextStatus];
              const selected = nextStatus === status;
              return (
                <DropdownMenuItem
                  key={nextStatus}
                  onClick={() => {
                    if (selected) return;
                    updateTask.mutate({
                      taskId: task.id,
                      status: nextStatus,
                    });
                  }}
                >
                  <StatusOptionIcon status={nextStatus} />
                  <span>{nextLabelKey ? t(nextLabelKey) : nextStatus}</span>
                  {selected && <Check className="ml-auto size-3.5" />}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
        <span
          className={
            closed
              ? "text-muted-foreground line-through decoration-muted-foreground/40 decoration-1"
              : ""
          }
        >
          {task.title}
        </span>
      </div>

      {hasPriorityEnergyLine && (
        <div
          className="pointer-events-none relative z-10 mt-1.5 flex items-center gap-1.5 text-xs"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {task.priority && <PriorityChip value={task.priority} />}
            {task.energyLevel && <EnergyChip value={task.energyLevel} />}
          </div>
          {hasTimeLine && (
            <div
              className="ml-auto flex shrink-0 items-center justify-end gap-1.5"
            >
              {due && (
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs ${dueChipClasses}`}
                >
                  <Calendar className="size-3" />
                  {formatDueDate(due, { locale })}
                </span>
              )}
              {recurrence && (
                <span className="inline-flex items-center gap-1 rounded bg-success px-1.5 py-0.5 text-xs text-success-foreground">
                  <RotateCw className="size-3" />
                  {recurrence.rule}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {hasMetadataLine && (
        <div className="pointer-events-none relative z-10 mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          {labels.map((label) => (
            <span
              key={label.name}
              className={`${KANBAN_CHIP_SIZE_CLASS} ${getLabelClasses(
                label.color,
              )}`}
            >
              {label.name}
            </span>
          ))}
          {contexts.map((c) => (
            <span
              key={c}
              className="rounded bg-info px-1.5 py-0.5 text-xs text-info-foreground"
            >
              {c}
            </span>
          ))}
        </div>
      )}

      {(assignee || activeRun) && (
        <div className="pointer-events-none relative z-10 mt-1.5 flex items-center gap-2">
          {assignee && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Bot className="size-3" />
              <span className="max-w-32 truncate">{assignee.name}</span>
            </span>
          )}
          {activeRun && (
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs ${
                activeRun.status === "running"
                  ? "bg-warning text-priority-high"
                  : "bg-info text-info-foreground"
              }`}
            >
              {activeRun.status === "running" ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <span className="size-2 rounded-full bg-current" />
              )}
              {activeRun.status}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
