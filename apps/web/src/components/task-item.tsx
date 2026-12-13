import { LiaoranIcon } from "@/components/logo-mark";
import type { Task, TaskStatus } from "@liaoran/shared";
import { buildTaskUpdatePatch, formatRecurrenceLabel } from "@liaoran/shared";
import { listAgentRunPill } from "@liaoran/shared/agent/run-indicator";
import {
  RUN_INDICATOR_TONE_CLASSES,
  RunIndicatorIcon,
} from "@/components/agent/run-indicator";
import {
  contextNamesFromLabels,
  filterLabelsByKind,
} from "@liaoran/shared/util/label-kind";
import {
  Archive,
  AtSign,
  BellRing,
  Calendar,
  Check,
  Folder,
  Hourglass,
  RotateCw,
  Tag,
  Terminal,
  Trash2,
  UserRound,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EnergyChip, PriorityChip } from "@/lib/task-meta";
import { useActiveAgentTaskIds, useAgents } from "@/hooks/use-agents";
import { useAckAgentReview } from "@/hooks/use-agent-review";
import { useProjects } from "@/hooks/use-projects";
import { useSections } from "@/hooks/use-sections";
import { useCurrentSpace } from "@/hooks/use-spaces";
import { useTaskOwnerLabel } from "@/hooks/use-task-owners";
import { useTaskFieldAnimation } from "@/hooks/use-task-field-animation";
import { useDeleteTask, useUpdateTask } from "@/hooks/use-tasks";
import { resolveChipHex } from "@/lib/chip-color";
import { taskAttentionMarker } from "@/lib/diagnostics";
import { useI18n } from "@/lib/i18n";
import { dueDateTone, formatDueDate } from "@/lib/task-due";
import { isAwaitingReviewTask } from "@/lib/task-filter-defs";
import {
  TASK_STATUS_CHIP_TONE,
  TASK_STATUS_LABEL_KEYS,
} from "@/lib/task-status";
import { cn } from "@/lib/utils";
import { useTaskOverridesStore } from "@/stores/task-overrides";
import { useUiStore } from "@/stores/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { InlineMarkdown } from "./ui/inline-markdown";
import { TaskStatusMenuItems } from "./task/status-menu";

export type TaskItemSurface = "default" | "to-review";

const AGENT_PILL_BASE =
  "inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-xs transition-colors";

function ProjectScopeChip({ label }: { label: string }) {
  const parts = label.split("/");

  return (
    <span
      className="inline-flex max-w-[180px] shrink-0 items-center overflow-hidden text-xs text-muted-foreground"
      title={label}
      data-testid="task-project-scope-chip"
    >
      <Folder className="mr-1 size-3 shrink-0 text-muted-foreground/70" />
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
  const [occurrenceCompleted, setOccurrenceCompleted] = useState(false);

  useEffect(() => {
    if (!occurrenceCompleted) return;
    const timer = setTimeout(() => setOccurrenceCompleted(false), 1400);
    return () => clearTimeout(timer);
  }, [occurrenceCompleted]);

  const setPatch = useTaskOverridesStore((s) => s.setPatch);
  const setDeleted = useTaskOverridesStore((s) => s.setDeleted);
  const clearOverride = useTaskOverridesStore((s) => s.clear);

  const ownOverride = useTaskOverridesStore((s) => s.overrides.get(task.id));
  const effectiveTask = ownOverride?.patch
    ? ({ ...task, ...ownOverride.patch } as Task)
    : task;

  const optimisticPatch = (patch: Partial<Task>) => {
    if (patch.status) setOccurrenceCompleted(false);
    setPatch(task.id, buildTaskUpdatePatch(task, patch));
    const settle = () => clearOverride(task.id);
    update.mutate(
      { taskId: task.id, ...patch },
      {
        onSuccess: (saved) => {
          settle();
          if (patch.status === "done" && saved.status === "next") {
            setOccurrenceCompleted(true);
          }
        },
        onError: settle,
      },
    );
  };

  task = effectiveTask;
  const rowRef = useRef<HTMLDivElement>(null);
  const ackLiaoran = useAckAgentReview();
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const taskListFocusTaskId = useUiStore((s) => s.taskListFocusTaskId);
  const consumeTaskListFocus = useUiStore((s) => s.consumeTaskListFocus);
  const contexts = contextNamesFromLabels(task.labels);
  const priority = task.priority ?? null;
  const energy = task.energyLevel ?? null;
  const labels = filterLabelsByKind(task.labels, "label");
  const status = task.status as TaskStatus;
  const statusLabel = t(TASK_STATUS_LABEL_KEYS[status]);
  const statusTone = TASK_STATUS_CHIP_TONE[status];
  const isDone = status === "done";
  const showCompleted = isDone || occurrenceCompleted;
  const completionRef = useTaskFieldAnimation<HTMLButtonElement>(
    showCompleted ? "done" : "open",
    { enabled: showCompleted, color: "var(--complete-action)" },
  );
  const isArchived = status === "archived";
  const { data: projects = [] } = useProjects(true);
  const { data: sections = [] } = useSections(task.projectId ?? null, {
    includeArchived: true,
  });
  const { data: agents = [] } = useAgents();
  const { isOrganization } = useCurrentSpace();
  const owner = useTaskOwnerLabel(task.assigneeId, agents);
  const { data: activeAgentTaskIds } = useActiveAgentTaskIds();
  const activeAgentRun = activeAgentTaskIds?.get(task.id) ?? null;
  const activeAgentTaskId = activeAgentRun?.id ?? null;

  const agentPill = activeAgentRun
    ? listAgentRunPill(activeAgentRun.status)
    : null;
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
  const dueLabel = formatDueDate(displayDate, { locale, schedule: task });
  const statusRef = useTaskFieldAnimation<HTMLButtonElement>(status, {
    color: "currentColor",
  });
  const dueDateRef = useTaskFieldAnimation<HTMLSpanElement>(dueLabel);

  const dueTone =
    isDone || isArchived ? "text-muted-foreground" : dueDateTone(displayDate);
  const recurrence = task.recurrence;
  const recurrenceLabel = recurrence
    ? formatRecurrenceLabel(recurrence, t)
    : null;

  const hasMetadataLine =
    !!dueLabel ||
    !!recurrenceLabel ||
    contexts.length > 0 ||
    labels.length > 0 ||
    priority !== null ||
    energy !== null ||
    !!projectScopeLabel ||
    !!assignee ||
    isOrganization;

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
      role="group"
      aria-label={task.title}
      tabIndex={0}
      onClick={() => openTaskDetail(task.id)}
      onKeyDown={(e) => {
        if (
          surface === "to-review" &&
          task.agentLastRunId &&
          e.key === "Enter"
        ) {
          e.preventDefault();
          ackLiaoran.mutate(task.id);
          return;
        }
        if (surface === "to-review" && (e.key === "e" || e.key === "E")) {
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
        "flex cursor-pointer items-start gap-3 rounded-md border border-border bg-background px-3 py-2.5 transition-colors hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        isStaleCapture &&
          "border-warning-border bg-warning-subtle/40 hover:bg-warning-subtle/60",
        isDone && "opacity-70",
        isArchived && "opacity-60",
        reviewStripeClass,
      )}
    >
      <button
        ref={completionRef}
        type="button"
        disabled={update.isPending || occurrenceCompleted}
        onClick={(e) => {
          stop(e);
          optimisticPatch(
            isDone ? { status: "inbox" as const } : { status: "done" as const },
          );
        }}
        className={cn(
          "group flex size-5 shrink-0 items-center justify-center rounded border transition motion-safe:active:scale-90",
          showCompleted
            ? "border-complete-action bg-complete-action hover:bg-complete-action-hover"
            : "border-muted-foreground/40 hover:border-primary",
        )}
        aria-label={
          occurrenceCompleted
            ? t("task.statusFeedback.occurrenceCompleted")
            : isDone
              ? t("task.markUndone")
              : t("task.markDone")
        }
        title={
          occurrenceCompleted
            ? t("task.statusFeedback.occurrenceCompleted")
            : isDone
              ? t("task.markUndone")
              : t("task.markDone")
        }
      >
        <Check
          className={cn(
            "size-3 transition-opacity",
            showCompleted
              ? "text-complete-action-foreground opacity-100"
              : "text-primary opacity-0 group-hover:opacity-100",
          )}
          strokeWidth={showCompleted ? 3 : 2}
        />
      </button>
      <div className="flex-1 min-w-0 text-left">
        <div className="min-w-0 break-words text-sm">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  ref={statusRef}
                  type="button"
                  disabled={update.isPending || occurrenceCompleted}
                  onClick={stop}
                  onPointerDown={stop}
                  aria-label={statusLabel}
                  className={cn(
                    "mr-2 inline-flex items-center whitespace-nowrap rounded px-2 py-0.5 align-middle text-xs font-medium transition hover:ring-1 hover:ring-ring/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    statusTone ?? "bg-muted/40 text-muted-foreground",
                  )}
                />
              }
            >
              {statusLabel}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-44" onClick={stop}>
              <TaskStatusMenuItems
                status={status}
                onSelect={(nextStatus) =>
                  optimisticPatch({ status: nextStatus })
                }
              />
            </DropdownMenuContent>
          </DropdownMenu>
          <span
            className={cn(
              "font-medium",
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
            {dueLabel && (
              <span
                ref={dueDateRef}
                className={cn(
                  "inline-flex items-center gap-1 rounded-sm leading-none",
                  dueTone,
                )}
              >
                <Calendar className="size-3" />
                {dueLabel}
                {task.alarmEnabled && !isDone && !isArchived && (
                  <BellRing
                    className="size-3"
                    aria-label={t("task.list.alarm")}
                  />
                )}
              </span>
            )}
            {recurrenceLabel && (
              <span className="inline-flex items-center gap-1 leading-none text-success-foreground">
                <RotateCw className="size-3" />
                {recurrenceLabel}
              </span>
            )}
            {contexts.map((c) => (
              <span
                key={c}
                className="inline-flex items-center gap-1 text-info-foreground"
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
                  className={cn(
                    "inline-flex items-center gap-1",
                    !hex && "text-muted-foreground",
                  )}
                  style={hex ? { color: hex } : undefined}
                >
                  <Tag className="size-3 opacity-70" />
                  {label.name}
                </span>
              );
            })}
            {priority && <PriorityChip value={priority} />}
            {energy && <EnergyChip value={energy} />}
            {projectScopeLabel && (
              <ProjectScopeChip label={projectScopeLabel} />
            )}
            {(assignee || isOrganization) && (
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                {isOrganization && !owner.isBot ? (
                  <UserRound className="size-3" />
                ) : (
                  <LiaoranIcon className="size-3" />
                )}
                {isOrganization ? owner.label : assignee?.name}
              </span>
            )}
            {activeAgentTaskId && agentPill && (
              <button
                type="button"
                onClick={(e) => {
                  stop(e);
                  openAgentTerminal(activeAgentTaskId);
                }}
                className={`${AGENT_PILL_BASE} ${RUN_INDICATOR_TONE_CLASSES[agentPill.tone]}`}
                title={t(agentPill.labelKey)}
                aria-label={t(agentPill.labelKey)}
              >
                <RunIndicatorIcon indicator={agentPill} className="size-3" />
                <span>{t(agentPill.labelKey)}</span>
              </button>
            )}
          </div>
        )}
      </div>
      {attentionMarker === "overdue" && !isDone && !isArchived && (
        <span
          className="inline-flex shrink-0 items-center gap-1 rounded bg-due-overdue px-1.5 py-0.5 text-xs font-medium text-due-overdue-foreground"
          title={t("task.list.overdueHint")}
        >
          <Hourglass className="size-3" />
          {t("task.list.overdue")}
        </span>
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
