import type { Task, TaskStatus } from "@liaoran/shared";
import { useSortable } from "@dnd-kit/react/sortable";
import { Bot, Calendar, Loader2, RotateCw } from "lucide-react";
import { useMemo } from "react";
import { useActiveAgentTaskIds, useAgents } from "@/hooks/use-agents";
import { getLabelClasses, useTaskLabels } from "@/hooks/use-labels";
import { isAwaitingReviewTask } from "@/lib/task-filter-defs";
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
  next: "bg-blue-500",
  in_progress: "bg-amber-500",
  waiting: "bg-violet-500",
  blocked: "bg-red-500",
  someday: "bg-zinc-500",
  reference: "bg-slate-500",
  done: "bg-emerald-500",
  archived: "bg-zinc-700",
};

function isOverdue(due: Date | null | undefined): boolean {
  if (!due) return false;
  const d = due instanceof Date ? due : new Date(due);
  return d.getTime() < Date.now();
}

function formatShortDate(value: Task["dueDate"]): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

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
  // Closed tasks aren't "late" — finished/archived rows skip the red
  // overdue pill even if the due date is in the past.
  const closed = task.status === "done" || task.status === "archived";
  const overdue = !closed && isOverdue(due);
  const recurrence = task.recurrence;
  const assignee = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : null;
  // Same stripe contract as TaskItem in the list views: emerald
  // left edge when the row carries unreviewed agent edits. Uses
  // `border-l-emerald-400` so it overrides only the left side of
  // the card's default `border-border`.
  const awaitingReview = isAwaitingReviewTask(task);
  const reviewStripeClass = awaitingReview
    ? "border-l-2 border-l-emerald-400"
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

      {(labels.length > 0 ||
        contexts.length > 0 ||
        due ||
        recurrence) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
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
              className="rounded bg-blue-500/10 px-1.5 py-0.5 text-xs text-blue-400"
            >
              {c}
            </span>
          ))}
          {due && (
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs ${
                overdue
                  ? "bg-red-500/10 text-red-400"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              <Calendar className="h-3 w-3" />
              {formatShortDate(due)}
            </span>
          )}
          {recurrence && (
            <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs text-emerald-400">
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
                  ? "bg-amber-500/10 text-amber-400"
                  : "bg-blue-500/10 text-blue-300"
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
