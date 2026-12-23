import { LiaoranIcon } from "@/components/logo-mark";
import type { Task, TaskStatus } from "@liaoran/shared";
import { buildTaskUpdatePatch, formatRecurrenceLabel } from "@liaoran/shared";
import {
  listAgentRunPill,
  type AgentRunIndicator,
} from "@liaoran/shared/agent/run-indicator";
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
        "group flex size-5.5 shrink-0 items-center justify-center rounded-[7px] border transition motion-safe:active:scale-90",
        showCompleted
          ? "border-complete-action bg-complete-action hover:bg-complete-action-hover"
          : "border-primary/45 hover:border-primary",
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
              "inline-flex shrink-0 items-center whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition hover:ring-1 hover:ring-ring/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
        "task-due inline-flex items-center gap-1.5 rounded-sm tabular-nums",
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

function TaskAgentPill({
  runId,
  pill,
}: {
  runId: string;
  pill: AgentRunIndicator;
}) {
  const { t } = useI18n();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);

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

function TaskItemMeta({
  task,
  closed,
  children,
}: {
  task: Task;
  closed: boolean;
  children: React.ReactNode;
}) {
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
    <div className="task-meta" data-testid="task-metadata-row">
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
            className="inline-flex items-center gap-1 text-muted-foreground"
          >
            <Tag className="size-3" color={hex} />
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
      {children}
    </div>
  );
}

function TaskAttentionBadge({
  marker,
  hideOverdue,
}: {
  marker: ReturnType<typeof taskAttentionMarker>;
  hideOverdue: boolean;
}) {
  const { t } = useI18n();
  if (marker === "overdue" && !hideOverdue) {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-due-overdue px-2 py-1 text-xs font-medium text-due-overdue-foreground"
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
        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-warning px-2 py-1 text-xs font-medium text-warning-foreground"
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
          className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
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
          "grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent",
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
  const { data: activeAgentTaskIds } = useActiveAgentTaskIds();
  const run = activeAgentTaskIds?.get(task.id);
  const runIndicator = run ? listAgentRunPill(run.status) : null;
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
        "task-row flex cursor-pointer items-center gap-2 @lg/task-sheet:gap-3.5 focus-visible:outline-none",
        attentionMarker === "staleCapture" && "task-row-stale",
        isDone && "opacity-70",
        isArchived && "opacity-60",
        isAwaitingReviewTask(task) && "border-l-2 border-review pl-2",
      )}
    >
      <TaskCompletionButton
        isDone={isDone}
        occurrenceCompleted={occurrenceCompleted}
        disabled={statusLocked}
        onToggle={() => optimisticPatch({ status: isDone ? "inbox" : "done" })}
      />
      <div className="task-row-content min-w-0 flex-1 text-left">
        <div className="task-row-title flex min-w-0 items-center gap-x-3 gap-y-1 text-base leading-6 @max-xs/task-sheet:flex-wrap">
          <TaskStatusChip
            status={status}
            disabled={statusLocked}
            onSelect={(nextStatus) => optimisticPatch({ status: nextStatus })}
          />
          <span
            className={cn(
              "min-w-0 flex-auto font-medium wrap-anywhere",
              closed &&
                "text-muted-foreground line-through decoration-muted-foreground/40 decoration-1",
            )}
          >
            <InlineMarkdown content={task.title} />
          </span>
        </div>
        <TaskItemMeta task={task} closed={closed}>
          {run?.id && runIndicator && (
            <TaskAgentPill runId={run.id} pill={runIndicator} />
          )}
        </TaskItemMeta>
      </div>
      <TaskAttentionBadge
        marker={attentionMarker}
        hideOverdue={closed || !!runIndicator?.hidesOverdue}
      />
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
