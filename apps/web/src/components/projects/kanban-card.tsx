import type { Task, TaskStatus } from "@liaoran/shared";
import { useSortable } from "@dnd-kit/react/sortable";
import { Bot, Calendar, Loader2, RotateCw } from "lucide-react";
import { useMemo } from "react";
import { useActiveAgentTaskIds, useAgents } from "@/hooks/use-agents";
import { getLabelClasses, useTaskLabels } from "@/hooks/use-labels";
import { dueDateChipClasses, formatDueDate } from "@/lib/task-due";
import { isAwaitingReviewTask } from "@/lib/task-filter-defs";
import { EnergyChip, PriorityChip } from "@/lib/task-meta";
import { useUiStore } from "@/stores/ui";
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

const STATUS_DOT: Partial<Record<TaskStatus, string>> = {
  inbox: "bg-muted-foreground",
  next: "bg-status-next-solid",
  in_progress: "bg-status-in-progress-solid",
  waiting: "bg-status-waiting-solid",
  blocked: "bg-status-blocked-solid",
  someday: "bg-status-someday-solid",
  reference: "bg-status-reference-solid",
  done: "bg-status-done-solid",
  archived: "bg-status-archived-solid",
};

export function KanbanCard({
  task,
  index,
  columnId,
}: {
  task: Task;
  index: number;
  columnId: string;
}) {
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const { data: agents = [] } = useAgents();
  const { data: activeAgentTaskIds } = useActiveAgentTaskIds();
  const activeRun = activeAgentTaskIds?.get(task.id) ?? null;
  const { data: labels = [] } = useTaskLabels(task.id);

  const { ref, isDragging } = useSortable({
    id: task.id,
    index,
    type: "task",
    accept: "task",
    group: columnId,
    data: { type: "task", task, columnId },
    plugins: SORTABLE_PLUGINS,
  });

  const contexts = useMemo(() => parseJsonArray<string>(task.contexts), [task.contexts]);
  const due = task.dueDate ?? null;
  // Closed tasks aren't "late" — finished/archived rows skip the
  // tiered tone (overdue/today/etc.) and read as muted.
  const closed = task.status === "done" || task.status === "archived";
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

  return (
    <div
      ref={ref}
      onClick={() => openTaskDetail(task.id)}
      className={`cursor-pointer rounded-md border border-border bg-background px-3 py-2 text-sm shadow-sm transition hover:bg-accent/40 ${reviewStripeClass} ${
        isDragging ? "opacity-50" : ""
      }`}
    >
      <div className="flex items-start gap-2">
        <span
          className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
            STATUS_DOT[task.status as TaskStatus] ?? "bg-muted-foreground"
          }`}
          title={task.status}
        />
        <div className="min-w-0 flex-1 font-medium leading-tight">{task.title}</div>
      </div>

      {(task.priority ||
        task.energyLevel ||
        labels.length > 0 ||
        contexts.length > 0 ||
        due ||
        recurrence) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          {task.priority && <PriorityChip value={task.priority} />}
          {task.energyLevel && <EnergyChip value={task.energyLevel} />}
          {labels.map((label) => (
            <span
              key={label.name}
              className={`rounded border px-1.5 py-0.5 text-xs ${getLabelClasses(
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
          {due && (
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs ${dueChipClasses}`}
            >
              <Calendar className="h-3 w-3" />
              {formatDueDate(due)}
            </span>
          )}
          {recurrence && (
            <span className="inline-flex items-center gap-1 rounded bg-success px-1.5 py-0.5 text-xs text-success-foreground">
              <RotateCw className="h-3 w-3" />
              {recurrence.rule}
            </span>
          )}
        </div>
      )}

      {(assignee || activeRun) && (
        <div className="mt-1.5 flex items-center gap-2">
          {assignee && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Bot className="h-3 w-3" />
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
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <span className="h-2 w-2 rounded-full bg-current" />
              )}
              {activeRun.status}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
