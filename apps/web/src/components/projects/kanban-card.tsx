import type { Task, TaskStatus } from "@liaoran/shared";
import { formatRecurrenceLabel, resolveChipHex } from "@liaoran/shared";
import { listAgentRunPill } from "@liaoran/shared/agent/run-indicator";
import {
  RUN_INDICATOR_TONE_CLASSES,
  RunIndicatorIcon,
} from "@/components/agent/run-indicator";
import { contextNamesFromLabels } from "@liaoran/shared/util/label-kind";
import {
  KeyboardSensor,
  PointerActivationConstraints,
  PointerSensor,
} from "@dnd-kit/dom";
import { useSortable } from "@dnd-kit/react/sortable";
import { Hourglass,
  AtSign,
  Bot,
  Calendar,
  RotateCw,
  Tag,
} from "lucide-react";
import { useActiveAgentTaskIds, useAgents } from "@/hooks/use-agents";
import { useTaskLabels } from "@/hooks/use-labels";
import { useUpdateTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { dueDateTone, formatDueDate } from "@/lib/task-due";
import { isOverdueTask } from "@/lib/diagnostics";
import { isAwaitingReviewTask } from "@/lib/task-filter-defs";
import { EnergyChip, PriorityChip } from "@/lib/task-meta";
import {
  TASK_STATUS_CHIP_TONE,
  TASK_STATUS_LABEL_KEYS,
} from "@/lib/task-status";
import { useUiStore } from "@/stores/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TaskStatusMenuItems } from "@/components/task/status-menu";
import { SORTABLE_PLUGINS } from "./dnd";

const KANBAN_CHIP_SIZE_CLASS = "rounded px-1.5 py-0.5 text-xs";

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
  const run = activeAgentTaskIds?.get(task.id) ?? null;
  const runIndicator = run ? listAgentRunPill(run.status) : null;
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

  const contexts = contextNamesFromLabels(task.labels);
  const due = task.dueDate ?? null;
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
  const dueTone = closed ? "text-muted-foreground" : dueDateTone(due);
  const recurrence = task.recurrence;
  const assignee = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : null;
  // Same review contract as task rows: unreviewed Liaoran edits get
  // a green border around the whole card instead of a side stripe.
  const awaitingReview = isAwaitingReviewTask(task);
  const reviewBorderClass = awaitingReview ? "border-review" : "";
  const status = task.status as TaskStatus;
  const statusLabelKey = TASK_STATUS_LABEL_KEYS[status];
  const statusTone = TASK_STATUS_CHIP_TONE[status];
  // One wrapping meta line, fields in the fixed order shared across
  // task surfaces: due time, contexts, labels, priority, energy,
  // assignee (+ run state). The board column already scopes the project.
  const hasMetaLine =
    !!due ||
    !!recurrence ||
    contexts.length > 0 ||
    labels.length > 0 ||
    !!task.priority ||
    !!task.energyLevel ||
    !!assignee ||
    !!runIndicator;

  return (
    <div
      ref={ref}
      className={`relative cursor-pointer rounded-md border border-border bg-background px-3 py-2 text-sm shadow-sm transition-colors hover:bg-accent/40 ${reviewBorderClass} ${closedOpacityClass} ${
        isDragging ? "shadow-lg" : ""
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
                className={`pointer-events-auto mr-1.5 inline-flex items-center whitespace-nowrap rounded px-2 py-0.5 text-xs align-middle transition hover:ring-1 hover:ring-ring/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${statusTone}`}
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
            <TaskStatusMenuItems
              status={status}
              onSelect={(nextStatus) =>
                updateTask.mutate({
                  taskId: task.id,
                  status: nextStatus,
                })
              }
            />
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

      {hasMetaLine && (
        <div className="pointer-events-none relative z-10 mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          {!closed && isOverdueTask(task, new Date()) && (
            <span
              className="inline-flex items-center gap-1 rounded bg-due-overdue px-1.5 py-0.5 text-xs font-medium leading-none text-due-overdue-foreground"
              title={t("task.list.overdueHint")}
            >
              <Hourglass className="size-3" />
              {t("task.list.overdue")}
            </span>
          )}
          {due && (
            <span
              className={`inline-flex items-center gap-1 text-xs leading-none ${dueTone}`}
            >
              <Calendar className="size-3" />
              {formatDueDate(due, { locale })}
            </span>
          )}
          {recurrence && (
            <span className="inline-flex items-center gap-1 text-xs leading-none text-success-foreground">
              <RotateCw className="size-3" />
              {formatRecurrenceLabel(recurrence, t)}
            </span>
          )}
          {contexts.map((c) => (
            <span
              key={c}
              className="inline-flex items-center gap-1 text-xs text-info-foreground"
            >
              <AtSign className="size-3 opacity-70" />
              {c.replace(/^@/, "")}
            </span>
          ))}
          {labels.map((label) => {
            const hex = resolveChipHex(label.color);
            return (
              <span
                key={label.name}
                className={
                  hex
                    ? "inline-flex items-center gap-1"
                    : "inline-flex items-center gap-1 text-muted-foreground"
                }
                style={hex ? { color: hex } : undefined}
              >
                <Tag className="size-3 opacity-70" />
                {label.name}
              </span>
            );
          })}
          {task.priority && <PriorityChip value={task.priority} />}
          {task.energyLevel && <EnergyChip value={task.energyLevel} />}
          {assignee && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Bot className="size-3" />
              <span className="max-w-32 truncate">{assignee.name}</span>
            </span>
          )}
          {runIndicator && (
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs ${RUN_INDICATOR_TONE_CLASSES[runIndicator.tone]}`}
            >
              <RunIndicatorIcon indicator={runIndicator} className="size-3" />
              {t(runIndicator.labelKey)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
