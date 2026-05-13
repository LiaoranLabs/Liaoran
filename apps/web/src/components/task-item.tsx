import type { Task, TaskStatus } from "@liaoran/shared";
import {
  Archive,
  Battery,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Loader2,
  Minus,
  RotateCw,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { useActiveAgentTaskIds, useAgents } from "@/hooks/use-agents";
import { useAckClarifyReview, useClarify } from "@/hooks/use-clarify";
import { useProjects } from "@/hooks/use-projects";
import { useDeleteTask, useUpdateTask } from "@/hooks/use-tasks";
import { resolveChipHex } from "@/lib/chip-color";
import { useI18n } from "@/lib/i18n";
import { buildMarkDonePatch } from "@/lib/recurring-task";
import { isAwaitingReviewTask } from "@/lib/task-filter-defs";
import { useTaskOverridesStore } from "@/stores/task-overrides";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/locales/schema";
import { useUiStore } from "@/stores/ui";
import { InlineMarkdown } from "./ui/inline-markdown";

const STATUS_LABEL_KEYS: Record<TaskStatus, TranslationKey> = {
  inbox: "task.status.inbox",
  next: "task.status.next",
  in_progress: "task.status.in_progress",
  waiting: "task.status.waiting",
  blocked: "task.status.blocked",
  someday: "task.status.someday",
  reference: "task.status.reference",
  done: "task.status.done",
  archived: "task.status.archived",
};

// Pill styling for the status chip. Keep palette aligned with kanban-card's
// STATUS_DOT (same hue per status) so the same task reads the same in every
// surface. Tones lean muted — the chip is metadata, not the primary content.
const STATUS_TONE: Record<TaskStatus, string> = {
  inbox: "border-muted-foreground/30 bg-muted/40 text-muted-foreground",
  next: "border-blue-500/30 bg-blue-500/10 text-blue-300",
  in_progress: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  waiting: "border-violet-500/30 bg-violet-500/10 text-violet-300",
  blocked: "border-red-500/30 bg-red-500/10 text-red-300",
  someday: "border-zinc-500/30 bg-zinc-500/10 text-zinc-300",
  reference: "border-slate-500/30 bg-slate-500/10 text-slate-300",
  done: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  archived: "border-zinc-700/40 bg-zinc-800/40 text-zinc-400",
};

const PRIORITY_DISPLAY: Record<
  NonNullable<Task["priority"]>,
  { Icon: typeof Minus; tone: string; labelKey: TranslationKey }
> = {
  urgent: {
    Icon: ChevronsUp,
    tone: "text-red-400",
    labelKey: "task.priority.urgent",
  },
  high: {
    Icon: ChevronUp,
    tone: "text-amber-400",
    labelKey: "task.priority.high",
  },
  medium: {
    Icon: Minus,
    tone: "text-muted-foreground",
    labelKey: "task.priority.medium",
  },
  low: {
    Icon: ChevronDown,
    tone: "text-slate-400",
    labelKey: "task.priority.low",
  },
};

const ENERGY_DISPLAY: Record<
  NonNullable<Task["energyLevel"]>,
  { Icon: typeof Zap; tone: string; labelKey: TranslationKey }
> = {
  high: { Icon: Zap, tone: "text-amber-400", labelKey: "task.energy.high" },
  medium: {
    Icon: Minus,
    tone: "text-muted-foreground",
    labelKey: "task.energy.medium",
  },
  low: { Icon: Battery, tone: "text-slate-400", labelKey: "task.energy.low" },
};

function parseJsonArray(value: unknown): string[] {
  if (Array.isArray(value)) return value as string[];
  if (typeof value !== "string" || value.length === 0) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function formatDueDate(value: Task["dueDate"]): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function dueDateTone(value: Task["dueDate"]): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const diffMs = d.getTime() - startOfToday.getTime();
  const diffDays = diffMs / 86_400_000;
  if (diffDays < 0) return "text-red-400";
  if (diffDays < 1) return "text-amber-400";
  if (diffDays < 7) return "text-foreground";
  return "text-muted-foreground";
}

/**
 * Surface the row is rendered in. "to-review" remaps Enter to ack
 * Liaoran changes (without opening detail) and binds E to open
 * detail for editing — per /plan-design-review's review-queue
 * keyboard contract. Other surfaces keep the legacy
 * Enter/Space → open-detail behavior.
 */
export type TaskItemSurface = "default" | "to-review";

/** Field-name → human label for the Liaoran-proposed diff pills. */
const LIAORAN_FIELD_LABELS: Record<string, string> = {
  status: "status",
  projectId: "project",
  sectionId: "section",
  areaId: "area",
  contexts: "context",
  dueDate: "due",
  priority: "priority",
  energyLevel: "energy",
  timeEstimate: "time",
  description: "description",
  assigneeId: "assignee",
  isFocusedToday: "today",
  blockerReason: "blocker",
};

function liaoranFieldLabel(field: string): string {
  return LIAORAN_FIELD_LABELS[field] ?? field;
}

export function TaskItem({
  task,
  surface = "default",
}: {
  task: Task;
  surface?: TaskItemSurface;
}) {
  const { t } = useI18n();
  const update = useUpdateTask();
  const del = useDeleteTask();
  // Optimistic-override stamps. See stores/task-overrides.ts. We
  // patch BEFORE the mutation so the list re-renders instantly even
  // if TanStack DB's own optimistic propagation feels network-bound.
  const setPatch = useTaskOverridesStore((s) => s.setPatch);
  const setDeleted = useTaskOverridesStore((s) => s.setDeleted);
  const clearOverride = useTaskOverridesStore((s) => s.clear);
  // Merge the override into the visible task so the row itself
  // (checkbox, status pill, etc.) reads the patched state.
  const ownOverride = useTaskOverridesStore((s) => s.overrides.get(task.id));
  const effectiveTask = ownOverride?.patch
    ? ({ ...task, ...ownOverride.patch } as Task)
    : task;
  // Past this point, use `effectiveTask` instead of `task` for any
  // status-derived flag the row reads (isDone / isArchived etc).
  task = effectiveTask;
  const ackLiaoran = useAckClarifyReview();
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  // To-review surface fetches the Clarify summary so each row can render
  // a "Liaoran proposed: status, project, due" pill list. React Query
  // dedups across rows that share the same clarifyLastRunId (the common
  // case: all 5 rows from one inbox triage point at the same run id).
  const clarifyFetchEnabled =
    surface === "to-review" && !!task.clarifyLastRunId;
  const { data: clarify } = useClarify(
    clarifyFetchEnabled ? task.clarifyLastRunId : null,
  );
  const proposedFields: string[] =
    clarifyFetchEnabled && clarify?.clarifySummary?.touchedTasks
      ? (clarify.clarifySummary.touchedTasks.find((tt) => tt.taskId === task.id)
          ?.fields ?? [])
      : [];

  const contexts = parseJsonArray(task.contexts);
  const priority = task.priority ?? null;
  const energy = task.energyLevel ?? null;
  const labels = task.labels ?? [];
  const status = task.status as TaskStatus;
  const currentLabelKey = STATUS_LABEL_KEYS[status];
  const statusTone = STATUS_TONE[status];
  const isDone = status === "done";
  const isArchived = status === "archived";
  const { data: projects = [] } = useProjects();
  const { data: agents = [] } = useAgents();
  const { data: activeAgentTaskIds } = useActiveAgentTaskIds();
  const activeAgentTaskId = activeAgentTaskIds?.get(task.id)?.id ?? null;
  const project = task.projectId
    ? projects.find((p) => p.id === task.projectId)
    : null;
  const assignee = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : null;
  const dueLabel = formatDueDate(task.dueDate);
  // Once a task is closed there's nothing to be late for — drop the
  // red/amber tone so finished rows don't keep screaming at the user.
  const dueTone =
    isDone || isArchived ? "text-muted-foreground" : dueDateTone(task.dueDate);
  const recurrence = task.recurrence;
  const recurrenceLabelKey = recurrence
    ? (`task.detail.recurrence.${recurrence.rule}` as TranslationKey)
    : null;
  const hasSubLine =
    contexts.length > 0 ||
    priority !== null ||
    energy !== null ||
    labels.length > 0;

  const awaitingReview = isAwaitingReviewTask(task);
  const reviewStripeClass = awaitingReview ? "border-l-2 border-emerald-400" : "";

  function stop(e: React.MouseEvent | React.PointerEvent) {
    e.stopPropagation();
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => openTaskDetail(task.id)}
      onKeyDown={(e) => {
        // Liaoran-review surface remaps Enter (ack only) and E (open
        // detail). Falls through to legacy Enter/Space → open-detail
        // for rows with no Liaoran activity, or surfaces other than to-review.
        if (
          surface === "to-review" &&
          task.clarifyLastRunId &&
          e.key === "Enter"
        ) {
          e.preventDefault();
          ackLiaoran.mutate(task.id);
          return;
        }
        if (
          surface === "to-review" &&
          (e.key === "e" || e.key === "E")
        ) {
          e.preventDefault();
          openTaskDetail(task.id);
          return;
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openTaskDetail(task.id);
        }
      }}
      className={cn(
        "flex cursor-pointer items-center gap-3 rounded-md border border-border bg-background px-3 py-2.5 transition-colors hover:bg-accent/30",
        isDone && "opacity-70",
        isArchived && "opacity-60",
        reviewStripeClass,
      )}
    >
      <button
        onClick={(e) => {
          stop(e);
          // Recurring tasks bump on done — mirror the server so the
          // optimistic UI doesn't flash `done` first. Toggling a
          // completed task back works as before (inbox).
          const patch = isDone
            ? { status: "inbox" as const }
            : buildMarkDonePatch(task);
          // Stamp the override BEFORE firing the mutation so any
          // filter list re-renders instantly with the patched state.
          // Cleared on success/error so the live data takes over.
          setPatch(task.id, patch);
          const settle = () => clearOverride(task.id);
          update.mutate(
            { taskId: task.id, ...patch },
            { onSuccess: settle, onError: settle },
          );
        }}
        className={cn(
          "group flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors",
          isDone
            ? "border-emerald-500 bg-emerald-500 hover:bg-emerald-500/90"
            : "border-muted-foreground/40 hover:border-primary",
        )}
        title={isDone ? t("task.markUndone") : t("task.markDone")}
      >
        <Check
          className={cn(
            "h-3 w-3 transition-opacity",
            isDone
              ? "text-white opacity-100"
              : "text-primary opacity-0 group-hover:opacity-100",
          )}
          strokeWidth={isDone ? 3 : 2}
        />
      </button>
      <span
        className={cn(
          "flex w-24 shrink-0 items-center justify-center self-center whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium",
          statusTone ?? "border-border bg-muted/40 text-muted-foreground",
        )}
      >
        {currentLabelKey ? t(currentLabelKey) : task.status}
      </span>
      <div className="flex-1 min-w-0 text-left">
        <div className="flex items-center gap-2 text-sm">
          <span
            className={cn(
              "min-w-0 flex-1 truncate font-medium",
              (isDone || isArchived) &&
                "text-muted-foreground line-through decoration-muted-foreground/40 decoration-1",
            )}
          >
            <InlineMarkdown content={task.title} />
          </span>
        </div>
        {hasSubLine && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            {priority && (
              <span
                className={cn(
                  "inline-flex items-center gap-1",
                  PRIORITY_DISPLAY[priority].tone,
                )}
                title={t(PRIORITY_DISPLAY[priority].labelKey)}
              >
                {(() => {
                  const Icon = PRIORITY_DISPLAY[priority].Icon;
                  return <Icon className="h-3 w-3" />;
                })()}
                {t(PRIORITY_DISPLAY[priority].labelKey)}
              </span>
            )}
            {energy && (
              <span
                className={cn(
                  "inline-flex items-center gap-1",
                  ENERGY_DISPLAY[energy].tone,
                )}
                title={t(ENERGY_DISPLAY[energy].labelKey)}
              >
                {(() => {
                  const Icon = ENERGY_DISPLAY[energy].Icon;
                  return <Icon className="h-3 w-3" />;
                })()}
                {t(ENERGY_DISPLAY[energy].labelKey)}
              </span>
            )}
            {labels.map((label) => {
              const hex = resolveChipHex(label.color);
              return (
                <span
                  key={label.name}
                  className={cn(
                    "rounded px-1.5 py-0.5",
                    hex
                      ? "text-foreground"
                      : "bg-muted/40 text-muted-foreground",
                  )}
                  style={hex ? { backgroundColor: `${hex}4d` } : undefined}
                >
                  {label.name}
                </span>
              );
            })}
            {contexts.map((c) => (
              <span
                key={c}
                className="rounded bg-blue-500/30 px-1.5 py-0.5 text-foreground"
              >
                {c}
              </span>
            ))}
          </div>
        )}
        {proposedFields.length > 0 && (
          <div
            className="mt-1 flex flex-wrap items-center gap-1.5 text-xs"
            data-testid="liaoran-diff-pills"
          >
            <span className="text-emerald-400">
              {t("task.liaoran.diff.label")}
            </span>
            {proposedFields.map((field) => (
              <span
                key={field}
                className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300"
              >
                {liaoranFieldLabel(field)}
              </span>
            ))}
          </div>
        )}
      </div>
      {dueLabel && (
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 text-xs leading-none",
            dueTone,
          )}
        >
          <Calendar className="h-3 w-3" />
          {dueLabel}
        </span>
      )}
      {recurrence && recurrenceLabelKey && (
        <span className="inline-flex shrink-0 items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs text-emerald-400">
          <RotateCw className="h-3 w-3" />
          {t(recurrenceLabelKey)}
        </span>
      )}
      {project && (
        <span className="inline-flex max-w-[120px] shrink-0 items-center truncate rounded border border-border bg-background px-2 py-0.5 text-xs text-muted-foreground">
          {project.name}
        </span>
      )}
      {assignee && (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-xs text-muted-foreground">
          @{assignee.name}
        </span>
      )}
      {activeAgentTaskId && (
        <button
          type="button"
          onClick={(e) => {
            stop(e);
            openAgentTerminal(activeAgentTaskId);
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-300 transition-colors hover:border-amber-500/50 hover:bg-amber-500/15"
          title={t("task.list.agentRunning")}
          aria-label={t("task.list.agentRunning")}
        >
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>{t("task.list.agentRunning")}</span>
        </button>
      )}
      {task.clarifyLastRunId && (
        <button
          onClick={(e) => {
            stop(e);
            if (task.clarifyLastRunId) {
              openAgentTerminal(task.clarifyLastRunId);
            }
          }}
          className="text-muted-foreground hover:text-foreground"
          title={t("task.liaoran.openTerminal")}
          aria-label={t("task.liaoran.openTerminal")}
        >
          <Terminal className="h-4 w-4" />
        </button>
      )}
      <button
        onClick={(e) => {
          stop(e);
          const settle = () => clearOverride(task.id);
          if (isArchived) {
            // Tombstone the row so it leaves every list instantly.
            setDeleted(task.id);
            del.mutate(task.id, { onSuccess: settle, onError: settle });
          } else {
            setPatch(task.id, { status: "archived" });
            update.mutate(
              { taskId: task.id, status: "archived" },
              { onSuccess: settle, onError: settle },
            );
          }
        }}
        className={cn(
          "text-muted-foreground",
          isArchived ? "hover:text-destructive" : "hover:text-foreground",
        )}
        disabled={del.isPending || update.isPending}
        title={isArchived ? t("task.delete") : t("task.archive")}
      >
        {isArchived ? (
          <Trash2 className="h-4 w-4" />
        ) : (
          <Archive className="h-4 w-4" />
        )}
      </button>
    </div>
  );
}

