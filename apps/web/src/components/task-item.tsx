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
import {
  useActiveAgentTaskIds,
  useAgents,
  type AgentSummary,
} from "@/hooks/use-agents";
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

function stop(e: React.MouseEvent | React.PointerEvent) {
  e.stopPropagation();
}

function useTaskItemEdits(task: Task) {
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
  const settle = () => clearOverride(task.id);

  const optimisticPatch = (patch: Partial<Task>) => {
    if (patch.status) setOccurrenceCompleted(false);
    setPatch(task.id, buildTaskUpdatePatch(task, patch));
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

  const remove = () => {
    setDeleted(task.id);
    del.mutate(task.id, { onSuccess: settle, onError: settle });
  };

  return {
    task: ownOverride?.patch
      ? ({ ...task, ...ownOverride.patch } as Task)
      : task,
    occurrenceCompleted,
    optimisticPatch,
    remove,
    saving: update.isPending,
    removing: del.isPending,
  };
}

function useProjectScopeLabel(task: Task) {
  const { data: projects = [] } = useProjects(true);
  const { data: sections = [] } = useSections(task.projectId ?? null, {
    includeArchived: true,
  });
  const project = task.projectId
    ? projects.find((p) => p.id === task.projectId)
    : null;
  if (!project) return null;
  const section = task.sectionId
    ? sections.find((s) => s.id === task.sectionId)
    : null;
  return `${project.name}${section ? `/${section.title}` : ""}`;
}

function TaskCompletionButton({
  isDone,
  occurrenceCompleted,
  disabled,
  onToggle,
}: {
  isDone: boolean;
  occurrenceCompleted: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  const showCompleted = isDone || occurrenceCompleted;
  const completionRef = useTaskFieldAnimation<HTMLButtonElement>(
    showCompleted ? "done" : "open",
    { enabled: showCompleted, color: "var(--complete-action)" },
  );
  const label = occurrenceCompleted
    ? t("task.statusFeedback.occurrenceCompleted")
    : isDone
      ? t("task.markUndone")
      : t("task.markDone");

  return (
    <button
      ref={completionRef}
      type="button"
      disabled={disabled}
      onClick={(e) => {
        stop(e);
        onToggle();
      }}
      className={cn(
        "group flex size-5 shrink-0 items-center justify-center rounded border transition motion-safe:active:scale-90",
        showCompleted
          ? "border-complete-action bg-complete-action hover:bg-complete-action-hover"
          : "border-muted-foreground/40 hover:border-primary",
      )}
      aria-label={label}
      title={label}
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
  );
}

function TaskStatusChip({
  status,
  disabled,
  onSelect,
}: {
  status: TaskStatus;
  disabled: boolean;
  onSelect: (status: TaskStatus) => void;
}) {
  const { t } = useI18n();
  const statusLabel = t(TASK_STATUS_LABEL_KEYS[status]);
  const statusTone = TASK_STATUS_CHIP_TONE[status];
  const statusRef = useTaskFieldAnimation<HTMLButtonElement>(status, {
    color: "currentColor",
  });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            ref={statusRef}
            type="button"
            disabled={disabled}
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
        <TaskStatusMenuItems status={status} onSelect={onSelect} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TaskDueChip({
  task,
  label,
  closed,
}: {
  task: Task;
  label: string;
  closed: boolean;
}) {
  const { t } = useI18n();
  const dueDateRef = useTaskFieldAnimation<HTMLSpanElement>(label);

  return (
    <span
      ref={dueDateRef}
      className={cn(
        "inline-flex items-center gap-1 rounded-sm leading-none",
        closed ? "text-muted-foreground" : dueDateTone(task.dueDate ?? null),
      )}
    >
      <Calendar className="size-3" />
      {label}
      {task.alarmEnabled && !closed && (
        <BellRing className="size-3" aria-label={t("task.list.alarm")} />
      )}
    </span>
  );
}

function TaskOwnerChip({
  task,
  agents,
  assignee,
  isOrganization,
}: {
  task: Task;
  agents: readonly AgentSummary[];
  assignee: AgentSummary | null | undefined;
  isOrganization: boolean;
}) {
  const owner = useTaskOwnerLabel(task.assigneeId, agents);

  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      {isOrganization && !owner.isBot ? (
        <UserRound className="size-3" />
      ) : (
        <LiaoranIcon className="size-3" />
      )}
      {isOrganization ? owner.label : assignee?.name}
    </span>
  );
}

function TaskAgentPill({ taskId }: { taskId: string }) {
  const { t } = useI18n();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const { data: activeAgentTaskIds } = useActiveAgentTaskIds();
  const run = activeAgentTaskIds?.get(taskId);
  const pill = run ? listAgentRunPill(run.status) : null;
  if (!run?.id || !pill) return null;
  const runId = run.id;

  return (
    <button
      type="button"
      onClick={(e) => {
        stop(e);
        openAgentTerminal(runId);
      }}
      className={`${AGENT_PILL_BASE} ${RUN_INDICATOR_TONE_CLASSES[pill.tone]}`}
      title={t(pill.labelKey)}
      aria-label={t(pill.labelKey)}
    >
      <RunIndicatorIcon indicator={pill} className="size-3" />
      <span>{t(pill.labelKey)}</span>
    </button>
  );
}

function TaskItemMeta({ task, closed }: { task: Task; closed: boolean }) {
  const { t, locale } = useI18n();
  const { data: agents = [] } = useAgents();
  const { isOrganization } = useCurrentSpace();
  const projectScopeLabel = useProjectScopeLabel(task);
  const contexts = contextNamesFromLabels(task.labels);
  const labels = filterLabelsByKind(task.labels, "label");
  const dueLabel = formatDueDate(task.dueDate ?? null, {
    locale,
    schedule: task,
  });
  const recurrenceLabel = task.recurrence
    ? formatRecurrenceLabel(task.recurrence, t)
    : null;
  const assignee = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : null;
  const showOwner = !!assignee || isOrganization;
  const hasMetadataLine = [
    dueLabel,
    recurrenceLabel,
    contexts.length,
    labels.length,
    task.priority,
    task.energyLevel,
    projectScopeLabel,
    showOwner,
  ].some(Boolean);
  if (!hasMetadataLine) return null;

  return (
    <div
      className="mt-1 flex flex-wrap items-center gap-1.5 text-xs"
      data-testid="task-metadata-row"
    >
      {dueLabel && <TaskDueChip task={task} label={dueLabel} closed={closed} />}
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
      {task.priority && <PriorityChip value={task.priority} />}
      {task.energyLevel && <EnergyChip value={task.energyLevel} />}
      {projectScopeLabel && <ProjectScopeChip label={projectScopeLabel} />}
      {showOwner && (
        <TaskOwnerChip
          task={task}
          agents={agents}
          assignee={assignee}
          isOrganization={isOrganization}
        />
      )}
      <TaskAgentPill taskId={task.id} />
    </div>
  );
}

function TaskAttentionBadge({
  marker,
  closed,
}: {
  marker: ReturnType<typeof taskAttentionMarker>;
  closed: boolean;
}) {
  const { t } = useI18n();
  if (marker === "overdue" && !closed) {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded bg-due-overdue px-1.5 py-0.5 text-xs font-medium text-due-overdue-foreground"
        title={t("task.list.overdueHint")}
      >
        <Hourglass className="size-3" />
        {t("task.list.overdue")}
      </span>
    );
  }
  if (marker === "staleCapture") {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded bg-warning px-1.5 py-0.5 text-xs font-medium text-warning-foreground"
        title={t("task.list.staleCapture")}
      >
        <Hourglass className="size-3" />
        {t("task.list.staleCapture")}
      </span>
    );
  }
  return null;
}

function TaskItemActions({
  lastRunId,
  isArchived,
  disabled,
  onRemove,
}: {
  lastRunId: string | null | undefined;
  isArchived: boolean;
  disabled: boolean;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);

  return (
    <>
      {lastRunId && (
        <button
          type="button"
          onClick={(e) => {
            stop(e);
            openAgentTerminal(lastRunId);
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
          onRemove();
        }}
        className={cn(
          "text-muted-foreground",
          isArchived ? "hover:text-destructive" : "hover:text-foreground",
        )}
        disabled={disabled}
        title={isArchived ? t("task.delete") : t("task.archive")}
      >
        {isArchived ? (
          <Trash2 className="size-4" />
        ) : (
          <Archive className="size-4" />
        )}
      </button>
    </>
  );
}

export function TaskItem({
  task: storedTask,
  surface = "default",
}: {
  task: Task;
  surface?: TaskItemSurface;
}) {
  const {
    task,
    occurrenceCompleted,
    optimisticPatch,
    remove,
    saving,
    removing,
  } = useTaskItemEdits(storedTask);
  const rowRef = useRef<HTMLDivElement>(null);
  const ackLiaoran = useAckAgentReview();
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const taskListFocusTaskId = useUiStore((s) => s.taskListFocusTaskId);
  const consumeTaskListFocus = useUiStore((s) => s.consumeTaskListFocus);
  const status = task.status as TaskStatus;
  const isDone = status === "done";
  const isArchived = status === "archived";
  const closed = isDone || isArchived;
  const statusLocked = saving || occurrenceCompleted;
  const attentionMarker = taskAttentionMarker(task, new Date());

  useEffect(() => {
    if (taskListFocusTaskId !== task.id) return;
    if (!consumeTaskListFocus(task.id)) return;
    rowRef.current?.focus({ preventScroll: true });
    rowRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [consumeTaskListFocus, task.id, taskListFocusTaskId]);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (surface === "to-review" && task.agentLastRunId && e.key === "Enter") {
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
  }

  return (
    <div
      ref={rowRef}
      role="group"
      aria-label={task.title}
      tabIndex={0}
      onClick={() => openTaskDetail(task.id)}
      onKeyDown={handleKeyDown}
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-md border border-border bg-background px-3 py-2.5 transition-colors hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        attentionMarker === "staleCapture" &&
          "border-warning-border bg-warning-subtle/40 hover:bg-warning-subtle/60",
        isDone && "opacity-70",
        isArchived && "opacity-60",
        isAwaitingReviewTask(task) && "border-l-2 border-review",
      )}
    >
      <TaskCompletionButton
        isDone={isDone}
        occurrenceCompleted={occurrenceCompleted}
        disabled={statusLocked}
        onToggle={() => optimisticPatch({ status: isDone ? "inbox" : "done" })}
      />
      <div className="flex-1 min-w-0 text-left">
        <div className="min-w-0 break-words text-sm">
          <TaskStatusChip
            status={status}
            disabled={statusLocked}
            onSelect={(nextStatus) => optimisticPatch({ status: nextStatus })}
          />
          <span
            className={cn(
              "font-medium",
              closed &&
                "text-muted-foreground line-through decoration-muted-foreground/40 decoration-1",
            )}
          >
            <InlineMarkdown content={task.title} />
          </span>
        </div>
        <TaskItemMeta task={task} closed={closed} />
      </div>
      <TaskAttentionBadge marker={attentionMarker} closed={closed} />
      <TaskItemActions
        lastRunId={task.agentLastRunId}
        isArchived={isArchived}
        disabled={removing || saving}
        onRemove={() =>
          isArchived ? remove() : optimisticPatch({ status: "archived" })
        }
      />
    </div>
  );
}
