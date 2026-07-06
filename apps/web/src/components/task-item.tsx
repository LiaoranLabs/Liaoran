import type { Task, TaskStatus } from "@liaoran/shared";
import { AGENT_TASK_STATUS_LABEL_KEYS } from "@liaoran/shared";
import {
  contextNamesFromLabels,
  filterLabelsByKind,
} from "@liaoran/shared/util/label-kind";
import {
  Archive,
  Calendar,
  Check,
  Hourglass,
  Loader2,
  MessageSquare,
  RotateCw,
  ShieldAlert,
  Terminal,
  Trash2,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { EnergyChip, PriorityChip } from "@/lib/task-meta";
import { useActiveAgentTaskIds, useAgents } from "@/hooks/use-agents";
import { useAckAgentReview, useAgentRun } from "@/hooks/use-agent-review";
import { useProjects } from "@/hooks/use-projects";
import { useSections } from "@/hooks/use-sections";
import { useDeleteTask, useUpdateTask } from "@/hooks/use-tasks";
import { resolveChipHex } from "@/lib/chip-color";
import { taskAttentionMarker } from "@/lib/diagnostics";
import { useI18n } from "@/lib/i18n";
import { buildMarkDonePatch } from "@/lib/recurring-task";
import { dueDateTone, formatDueDate } from "@/lib/task-due";
import { isAwaitingReviewTask } from "@/lib/task-filter-defs";
import {
  TASK_STATUS_CHIP_TONE,
  TASK_STATUS_LABEL_KEYS,
} from "@/lib/task-status";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/locales/schema";
import { useTaskOverridesStore } from "@/stores/task-overrides";
import { useUiStore } from "@/stores/ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { InlineMarkdown } from "./ui/inline-markdown";
import { TaskStatusMenuItems } from "./task/status-menu";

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

const AGENT_PILL_BASE =
  "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors";

/** Active-run pill: one row per status so label / style / icon can never
 * skew apart. Runs needing the USER (reply, approval) read info; queued
 * reads muted (never the busy spinner); in-flight reads warning. */
const AGENT_PILL: Record<
  "pending" | "running" | "discussion" | "awaiting_approval",
  { labelKey: TranslationKey; className: string; icon: "hourglass" | "spinner" | "chat" | "shield" }
> = {
  pending: {
    labelKey: AGENT_TASK_STATUS_LABEL_KEYS.pending,
    className: `${AGENT_PILL_BASE} border-border bg-muted text-muted-foreground hover:bg-accent`,
    icon: "hourglass",
  },
  running: {
    labelKey: "task.list.agentRunning",
    className: `${AGENT_PILL_BASE} border-warning-border bg-warning text-warning-foreground hover:border-warning-border-strong hover:bg-warning-hover`,
    icon: "spinner",
  },
  discussion: {
    labelKey: "task.list.agentWaiting",
    className: `${AGENT_PILL_BASE} border-info-border bg-info text-info-foreground hover:bg-info-hover`,
    icon: "chat",
  },
  awaiting_approval: {
    labelKey: "task.list.agentApproval",
    className: `${AGENT_PILL_BASE} border-info-border bg-info text-info-foreground hover:bg-info-hover`,
    icon: "shield",
  },
};

const AGENT_PILL_ICONS = {
  hourglass: <Hourglass className="size-3" />,
  spinner: <Loader2 className="size-3 animate-spin" />,
  chat: <MessageSquare className="size-3" />,
  shield: <ShieldAlert className="size-3" />,
} as const;

function agentPillFor(status: string) {
  return (
    (AGENT_PILL as Record<string, (typeof AGENT_PILL)["running"]>)[status] ??
    AGENT_PILL.running
  );
}

function ProjectScopeChip({ label }: { label: string }) {
  const parts = label.split("/");

  return (
    <span
      className="inline-flex max-w-[180px] shrink-0 items-center overflow-hidden rounded border border-border bg-background px-2 py-0.5 text-xs text-muted-foreground"
      title={label}
      data-testid="task-project-scope-chip"
    >
      <span className="block min-w-0 truncate">
        {parts.map((part, index) => (
          <span key={`${part}:${index}`}>
            {index > 0 && (
              <span
                className="mx-1 text-muted-foreground/70"
                data-testid="task-project-scope-separator"
              >
                /
              </span>
            )}
            {part}
          </span>
        ))}
      </span>
    </span>
  );
}

export function TaskItem({
  task,
  surface = "default",
}: {
  task: Task;
  surface?: TaskItemSurface;
}) {
  const { t, locale } = useI18n();
  const update = useUpdateTask();
  const del = useDeleteTask();
  // Optimistic-override stamps. See stores/task-overrides.ts. We
  // patch BEFORE the mutation so the list re-renders instantly even
  // if the local-db selector propagation feels network-bound.
  const setPatch = useTaskOverridesStore((s) => s.setPatch);
  const setDeleted = useTaskOverridesStore((s) => s.setDeleted);
  const clearOverride = useTaskOverridesStore((s) => s.clear);
  // Merge the override into the visible task so the row itself
  // (checkbox, status pill, etc.) reads the patched state.
  const ownOverride = useTaskOverridesStore((s) => s.overrides.get(task.id));
  const effectiveTask = ownOverride?.patch
    ? ({ ...task, ...ownOverride.patch } as Task)
    : task;
  // Stamp the override BEFORE firing the mutation so any filter list
  // re-renders instantly with the patched state, then clear it on
  // success/error so the live data takes over.
  const optimisticPatch = (patch: Partial<Task>) => {
    setPatch(task.id, patch);
    const settle = () => clearOverride(task.id);
    update.mutate(
      { taskId: task.id, ...patch },
      { onSuccess: settle, onError: settle },
    );
  };
  // Past this point, use `effectiveTask` instead of `task` for any
  // status-derived flag the row reads (isDone / isArchived etc).
  task = effectiveTask;
  const rowRef = useRef<HTMLDivElement>(null);
  const ackLiaoran = useAckAgentReview();
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const taskListFocusTaskId = useUiStore((s) => s.taskListFocusTaskId);
  const consumeTaskListFocus = useUiStore((s) => s.consumeTaskListFocus);
  // To-review surface fetches the Clarify summary so each row can render
  // a "Liaoran proposed: status, project, due" pill list. React Query
  // dedups across rows that share the same agentLastRunId (the common
  // case: all 5 rows from one inbox triage point at the same run id).
  const clarifyFetchEnabled =
    surface === "to-review" && !!task.agentLastRunId;
  const { data: clarify } = useAgentRun(
    clarifyFetchEnabled ? task.agentLastRunId : null,
  );
  const proposedFields: string[] =
    clarifyFetchEnabled && clarify?.runSummary?.touchedTasks
      ? (clarify.runSummary.touchedTasks.find((tt) => tt.taskId === task.id)
          ?.fields ?? [])
      : [];

  const contexts = contextNamesFromLabels(task.labels);
  const priority = task.priority ?? null;
  const energy = task.energyLevel ?? null;
  const labels = filterLabelsByKind(task.labels, "label");
  const status = task.status as TaskStatus;
  const statusLabel = t(TASK_STATUS_LABEL_KEYS[status]);
  const statusTone = TASK_STATUS_CHIP_TONE[status];
  const isDone = status === "done";
  const isArchived = status === "archived";
  const { data: projects = [] } = useProjects(true);
  const { data: sections = [] } = useSections(task.projectId ?? null, {
    includeArchived: true,
  });
  const { data: agents = [] } = useAgents();
  const { data: activeAgentTaskIds } = useActiveAgentTaskIds();
  const activeAgentRun = activeAgentTaskIds?.get(task.id) ?? null;
  const activeAgentTaskId = activeAgentRun?.id ?? null;
  // Runs that need the USER to act get distinct pills instead of the
  // busy spinner (pending/running both read as "the agent is on it"):
  // "discussion" waits on a chat reply, "awaiting_approval" waits on an
  // approval decision.
  const agentPill = activeAgentRun ? agentPillFor(activeAgentRun.status) : null;
  const project = task.projectId
    ? projects.find((p) => p.id === task.projectId)
    : null;
  const section = task.sectionId
    ? sections.find((s) => s.id === task.sectionId)
    : null;
  const projectScopeLabel = project
    ? `${project.name}${section ? `/${section.title}` : ""}`
    : null;
  const assignee = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : null;
  const displayDate = task.dueDate ?? null;
  const dueLabel = formatDueDate(displayDate, { locale });
  // Once a task is closed there's nothing to be late for — drop the
  // overdue/today tone so finished rows do not keep screaming at the user.
  const dueTone =
    isDone || isArchived ? "text-muted-foreground" : dueDateTone(displayDate);
  const recurrence = task.recurrence;
  const recurrenceLabelKey = recurrence
    ? (`task.detail.recurrence.${recurrence.rule}` as TranslationKey)
    : null;
  const hasMetadataLine =
    priority !== null ||
    energy !== null ||
    contexts.length > 0 ||
    labels.length > 0;

  const awaitingReview = isAwaitingReviewTask(task);
  const reviewStripeClass = awaitingReview ? "border-l-2 border-review" : "";
  const attentionMarker = taskAttentionMarker(task, new Date());
  const isStaleCapture = attentionMarker === "staleCapture";

  function stop(e: React.MouseEvent | React.PointerEvent) {
    e.stopPropagation();
  }

  useEffect(() => {
    if (taskListFocusTaskId !== task.id) return;
    if (!consumeTaskListFocus(task.id)) return;
    rowRef.current?.focus({ preventScroll: true });
    rowRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [consumeTaskListFocus, task.id, taskListFocusTaskId]);

  return (
    <div
      ref={rowRef}
      role="button"
      tabIndex={0}
      onClick={() => openTaskDetail(task.id)}
      onKeyDown={(e) => {
        // Liaoran-review surface remaps Enter (ack only) and E (open
        // detail). Falls through to legacy Enter/Space → open-detail
        // for rows with no Liaoran activity, or surfaces other than to-review.
        if (
          surface === "to-review" &&
          task.agentLastRunId &&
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
        "flex cursor-pointer items-center gap-3 rounded-md border border-border bg-background px-3 py-2.5 transition-colors hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        isStaleCapture &&
          "border-warning-border bg-warning-subtle/40 hover:bg-warning-subtle/60",
        isDone && "opacity-70",
        isArchived && "opacity-60",
        reviewStripeClass,
      )}
    >
      <button
        type="button"
        onClick={(e) => {
          stop(e);
          // Recurring tasks bump on done — mirror the server so the
          // optimistic UI doesn't flash `done` first. Toggling a
          // completed task back works as before (inbox).
          optimisticPatch(
            isDone ? { status: "inbox" as const } : buildMarkDonePatch(task),
          );
        }}
        className={cn(
          "group flex size-5 shrink-0 items-center justify-center rounded border transition-colors",
          isDone
            ? "border-complete-action bg-complete-action hover:bg-complete-action-hover"
            : "border-muted-foreground/40 hover:border-primary",
        )}
        title={isDone ? t("task.markUndone") : t("task.markDone")}
      >
        <Check
          className={cn(
            "size-3 transition-opacity",
            isDone
              ? "text-complete-action-foreground opacity-100"
              : "text-primary opacity-0 group-hover:opacity-100",
          )}
          strokeWidth={isDone ? 3 : 2}
        />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              onClick={stop}
              onPointerDown={stop}
              aria-label={statusLabel}
              className={cn(
                "flex w-24 shrink-0 items-center justify-center self-center whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium transition hover:ring-1 hover:ring-ring/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                statusTone ?? "border-border bg-muted/40 text-muted-foreground",
              )}
            />
          }
        >
          {statusLabel}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-44" onClick={stop}>
          <TaskStatusMenuItems
            status={status}
            onSelect={(nextStatus) => optimisticPatch({ status: nextStatus })}
          />
        </DropdownMenuContent>
      </DropdownMenu>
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
        {hasMetadataLine && (
          <div
            className="mt-1 flex flex-wrap items-center gap-1.5 text-xs"
            data-testid="task-metadata-row"
          >
            {priority && <PriorityChip value={priority} />}
            {energy && <EnergyChip value={energy} />}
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
                className="rounded bg-info-hover px-1.5 py-0.5 text-foreground"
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
            <span className="text-success-foreground">
              {t("task.liaoran.diff.label")}
            </span>
            {proposedFields.map((field) => (
              <span
                key={field}
                className="rounded bg-success px-1.5 py-0.5 text-success-foreground"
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
          <Calendar className="size-3" />
          {dueLabel}
        </span>
      )}
      {recurrence && recurrenceLabelKey && (
        <span className="inline-flex shrink-0 items-center gap-1 rounded bg-success px-1.5 py-0.5 text-xs text-success-foreground">
          <RotateCw className="size-3" />
          {t(recurrenceLabelKey)}
        </span>
      )}
      {projectScopeLabel && (
        <ProjectScopeChip label={projectScopeLabel} />
      )}
      {isStaleCapture && (
        <span
          className="inline-flex shrink-0 items-center gap-1 rounded bg-warning px-1.5 py-0.5 text-xs font-medium text-warning-foreground"
          title={t("task.list.staleCapture")}
        >
          <Hourglass className="size-3" />
          {t("task.list.staleCapture")}
        </span>
      )}
      {assignee && (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-xs text-muted-foreground">
          @{assignee.name}
        </span>
      )}
      {activeAgentTaskId && agentPill && (
        <button
          type="button"
          onClick={(e) => {
            stop(e);
            openAgentTerminal(activeAgentTaskId);
          }}
          className={agentPill.className}
          title={t(agentPill.labelKey)}
          aria-label={t(agentPill.labelKey)}
        >
          {AGENT_PILL_ICONS[agentPill.icon]}
          <span>{t(agentPill.labelKey)}</span>
        </button>
      )}
      {task.agentLastRunId && (
        <button
          type="button"
          onClick={(e) => {
            stop(e);
            if (task.agentLastRunId) {
              openAgentTerminal(task.agentLastRunId);
            }
          }}
          className="text-muted-foreground hover:text-foreground"
          title={t("task.liaoran.openTerminal")}
          aria-label={t("task.liaoran.openTerminal")}
        >
          <Terminal className="size-4" />
        </button>
      )}
      <button
        type="button"
        onClick={(e) => {
          stop(e);
          if (isArchived) {
            // Tombstone the row so it leaves every list instantly.
            setDeleted(task.id);
            const settle = () => clearOverride(task.id);
            del.mutate(task.id, { onSuccess: settle, onError: settle });
          } else {
            optimisticPatch({ status: "archived" });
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
          <Trash2 className="size-4" />
        ) : (
          <Archive className="size-4" />
        )}
      </button>
    </div>
  );
}
