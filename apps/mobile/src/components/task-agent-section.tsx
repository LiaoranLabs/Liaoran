import {
  AGENT_TASK_STATUS_LABEL_KEYS,
  agentRunAwaitsComment,
  findActiveAgentRun,
  isAwaitingReviewTask,
  taskEventScheduleChange,
  taskIdleStatusKey,
  taskTerminalRunId,
  TASK_EVENTS,
  TASK_EVENT_MENU_KEYS,
  type Task,
  type TaskEvent,
} from "@liaoran/shared";
import {
  findSecretaryAgent,
  getAgentDisplayName,
  isLiaoranOwned,
  localizeDefaultAgentName,
} from "@liaoran/shared/agent/display-name";
import {
  CheckCircle2,
  Clock3,
  Logs,
  MessageCircle,
  Play,
  RotateCw,
  Square,
  UserRound,
  XCircle,
  Zap,
  type LucideIcon,
} from "lucide-react-native";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { BottomSheet } from "./bottom-sheet";
import { TaskHumanOwnerOptions } from "./task-human-owner-options";
import { useSpaceSnapshot } from "../stores/space-store";
import { Icon as UiIcon } from "./ui/icon";
import { useAutoAckTaskOnMount } from "../lib/use-agent-review";
import { confirmDestructive, showAlert } from "../lib/alerts";
import { useI18n } from "../lib/i18n";
import { openAgentTerminal } from "../lib/navigation";
import { formatCopy } from "../lib/i18n-format";
import { useAfterSheetDismiss } from "../lib/use-after-sheet-dismiss";
import { cn } from "../lib/utils";
import { lastFinishedRun } from "@liaoran/shared/agent/activity-timeline";
import { formatRelativeTime } from "@liaoran/shared/util/date-display";
import { agentRunIndicator } from "@liaoran/shared/agent/run-indicator";
import { RUN_INDICATOR_ICONS } from "./agent-run-indicator";
import { useNextRunCountdown } from "./use-next-run-countdown";
import { TONE_CLASSES, type TokenClassNames } from "../styles/themes/classes";
import {
  useAgentTasks,
  useAgents,
  useRunAgent,
  useStopAgentTask,
  type AgentTaskRow,
} from "../lib/use-agents";

interface StatusBadge {
  Icon: LucideIcon;
  classes: TokenClassNames;
}

function runStatusBadge(status: AgentTaskRow["status"]): StatusBadge {
  const indicator = agentRunIndicator(status);
  if (indicator) {
    return {
      Icon: RUN_INDICATOR_ICONS[indicator.icon],
      classes: TONE_CLASSES[indicator.tone],
    };
  }
  if (status === "completed") {
    return { Icon: CheckCircle2, classes: TONE_CLASSES.success };
  }
  if (status === "failed") {
    return { Icon: XCircle, classes: TONE_CLASSES.danger };
  }
  return { Icon: XCircle, classes: TONE_CLASSES.neutral };
}

export function TaskAgentTerminalButton({
  task,
  onBeforeOpen,
  showRunning = false,
}: {
  task: Task;
  onBeforeOpen?: () => void;
  showRunning?: boolean;
}) {
  const { t } = useI18n();
  const { data: runs = [] } = useAgentTasks(task.id);
  const running = findActiveAgentRun(runs)?.status === "running";
  if (running && !showRunning) return null;
  const runId = taskTerminalRunId(task, runs);
  if (!runId) return null;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        onBeforeOpen?.();
        openAgentTerminal(runId);
      }}
      className="min-h-11 flex-row items-center gap-1.5 rounded-md border border-border px-3 active:bg-muted"
    >
      {running ? (
        <ActivityIndicator size="small" />
      ) : (
        <UiIcon as={Logs} size={16} className="text-muted-foreground" />
      )}
      <Text className="text-foreground text-sm font-medium">
        {t(running ? "agentTask.status.running" : "terminal.open")}
      </Text>
    </Pressable>
  );
}

export function AgentActivityBanner({
  task,
  onReplyPress,
  onBeforeOpen,
}: {
  task: Task;
  onReplyPress?: () => void;
  onBeforeOpen?: () => void;
}) {
  const { t, locale } = useI18n();
  const { data: rows = [] } = useAgentTasks(task.id);
  const { data: agents = [] } = useAgents();
  const run = useRunAgent();
  const stop = useStopAgentTask();

  const active = findActiveAgentRun(rows);
  const awaitingReview = isAwaitingReviewTask(task);
  const reviewRunId = task.agentLastRunId;
  useAutoAckTaskOnMount(awaitingReview ? task.id : null);

  const assignee = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : undefined;

  if (active) {
    const badge = runStatusBadge(active.status);
    const isDiscussion = active.status === "discussion";

    const isWaitingReply = agentRunAwaitsComment({
      status: active.status,
      kind: active.kind,
    });
    const stopLabel = isWaitingReply ? t("common.cancel") : t("terminal.stop");
    const startedAt = active.startedAt ?? active.createdAt;
    return (
      <Pressable
        onPress={
          isDiscussion && onReplyPress
            ? onReplyPress
            : () => {
                onBeforeOpen?.();
                openAgentTerminal(active.id);
              }
        }
        className={cn(
          "mx-4 mt-3 flex-row items-center rounded-md border px-3.5 py-3 active:opacity-80",
          isDiscussion
            ? `${TONE_CLASSES.info.bg} ${TONE_CLASSES.info.border}`
            : `${TONE_CLASSES.warning.bg} ${TONE_CLASSES.warning.border}`,
        )}
      >
        {isDiscussion ? (
          <UiIcon as={MessageCircle} className={badge.classes.text} size={16} />
        ) : (
          <ActivityIndicator size="small" />
        )}
        <View className="flex-1 ml-2 min-w-0">
          <Text
            className={cn("text-base font-medium", badge.classes.text)}
            numberOfLines={1}
          >
            {active.agentName
              ? localizeDefaultAgentName(active.agentName, t("brand.agentName"))
              : "Agent"}{" "}
            · {t(AGENT_TASK_STATUS_LABEL_KEYS[active.status])}
          </Text>
          <Text className="text-muted-foreground text-sm">
            {formatRelativeTime(startedAt, locale)}
          </Text>
        </View>
        <Pressable
          onPress={(e) => {
            e.stopPropagation();
            if (stop.isPending) return;
            stop.mutate({ agentTaskId: active.id, taskId: task.id });
          }}
          disabled={stop.isPending}
          hitSlop={8}
          className="flex-row items-center rounded-full border border-border bg-background px-2.5 py-1.5 active:opacity-70"
          style={{ opacity: stop.isPending ? 0.5 : 1 }}
        >
          <UiIcon as={Square} className="text-muted-foreground" size={14} />
          <Text className="text-muted-foreground text-sm ml-1">
            {stopLabel}
          </Text>
        </Pressable>
      </Pressable>
    );
  }

  if (awaitingReview && reviewRunId) {
    const touchedAt = task.agentLastTouchedAt
      ? formatRelativeTime(task.agentLastTouchedAt, locale)
      : "just now";
    return (
      <Pressable
        onPress={() => openAgentTerminal(reviewRunId)}
        accessibilityRole="button"
        className="mx-4 mt-3 flex-row items-start rounded-md border border-review-border bg-review px-3.5 py-3 active:opacity-80"
      >
        <UiIcon
          as={CheckCircle2}
          className="mt-0.5 text-review-foreground"
          size={16}
        />
        <View className="flex-1 ml-2 min-w-0">
          <Text className="text-review-foreground text-base font-medium">
            {t("task.detail.liaoran.reviewReady")}
          </Text>
          <Text className="mt-1 text-review-foreground text-sm">
            {touchedAt}
          </Text>
        </View>
      </Pressable>
    );
  }

  if (assignee?.botConfig) {
    const agentBound = !!(
      assignee.botConfig.provider && assignee.botConfig.model
    );
    const assigneeName = getAgentDisplayName(assignee, t("brand.agentName"));
    const handleRun = () => {
      if (!agentBound || run.isPending) return;
      run.mutate({ agentId: assignee.id, taskId: task.id });
    };
    return (
      <Pressable
        onPress={handleRun}
        disabled={!agentBound || run.isPending}
        className="flex-row items-center mx-4 mt-3 rounded-md border border-primary/40 bg-primary/10 px-3.5 py-3 active:opacity-80"
        style={{ opacity: agentBound && !run.isPending ? 1 : 0.5 }}
      >
        {run.isPending ? (
          <ActivityIndicator size="small" />
        ) : (
          <UiIcon as={Play} className="text-primary" size={16} />
        )}
        <Text className="text-primary text-base font-medium ml-2">
          {formatCopy(t("task.detail.agent.run"), { name: assigneeName })}
        </Text>
      </Pressable>
    );
  }

  return null;
}

function AgentActionRow({
  icon,
  label,
  onPress,
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      className="flex-row items-center px-4 py-3.5 active:bg-muted"
      style={{ opacity: disabled ? 0.5 : 1 }}
    >
      <UiIcon as={icon} className="text-foreground" size={18} />
      <Text className="text-foreground text-base ml-3">{label}</Text>
    </Pressable>
  );
}

export function TaskAgentActionSheet({
  task,
  open,
  onClose,
  onPatch,
  onSchedule,
}: {
  task: Task;
  open: boolean;
  onClose: () => void;
  onPatch: (body: Partial<Task>) => void;
  onSchedule: () => void;
}) {
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  const { data: rows = [] } = useAgentTasks(task.id);
  const run = useRunAgent();
  const stop = useStopAgentTask();
  const afterSheet = useAfterSheetDismiss();
  const scope = useSpaceSnapshot();
  const organization = scope.space?.kind === "organization";

  const assignee = agents.find((agent) => agent.id === task.assigneeId);
  const secretary = findSecretaryAgent(agents);
  const actionAgentName = getAgentDisplayName(
    assignee ?? secretary,
    t("brand.agentName"),
  );
  const liaoranOwned = isLiaoranOwned(task.assigneeId, agents);
  const activeRun = findActiveAgentRun(rows);
  const isBound = !!(
    assignee?.botConfig?.provider && assignee?.botConfig?.model
  );

  function showRunError(error: unknown) {
    showAlert(
      t("terminal.failed"),
      error instanceof Error ? error.message : String(error),
    );
  }

  function dispatchRun(agentId: string, mode?: "handover") {
    onClose();
    run.mutate(
      { agentId, taskId: task.id, mode },
      {
        onSuccess: (result) => {
          if (result?.id) openAgentTerminal(result.id);
        },
        onError: showRunError,
      },
    );
  }

  function handOverNow() {
    if (!secretary || run.isPending) return;
    onPatch({ assigneeId: secretary.id });
    dispatchRun(secretary.id, "handover");
  }

  function handOverSchedule() {
    if (!secretary) return;
    onPatch({ assigneeId: secretary.id });
    onClose();
    afterSheet.defer(onSchedule);
  }

  function handOverOnEvent(event: TaskEvent) {
    if (!secretary) return;
    onPatch({ assigneeId: secretary.id, ...taskEventScheduleChange(event) });
    onClose();
  }

  function runAssignee() {
    if (!assignee || !isBound || run.isPending) return;
    dispatchRun(assignee.id);
  }

  function commitTakeBack() {
    if (activeRun) {
      stop.mutate(
        { agentTaskId: activeRun.id, taskId: task.id },
        { onError: showRunError },
      );
    }
    onPatch({ assigneeId: null });
    onClose();
  }

  function takeBack() {
    if (!activeRun) {
      commitTakeBack();
      return;
    }
    confirmDestructive({
      title: t("task.owner.takeBack"),
      message: t("task.owner.takeBackConfirm"),
      confirmLabel: t("task.owner.takeBack"),
      cancelLabel: t("common.cancel"),
      onConfirm: commitTakeBack,
    });
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      onDismiss={afterSheet.flush}
      maxHeightRatio={organization ? 0.75 : 0.5}
    >
      <ScrollView contentContainerClassName="py-2">
        {organization ? (
          <TaskHumanOwnerOptions
            task={task}
            active={open}
            onPatch={onPatch}
            onClose={onClose}
          />
        ) : null}
        {liaoranOwned ? (
          <>
            <AgentActionRow
              icon={Play}
              label={formatCopy(t("task.detail.agent.run"), {
                name: actionAgentName,
              })}
              onPress={runAssignee}
              disabled={!isBound || run.isPending}
            />
            {!organization ? (
              <>
                <View className="h-px bg-border mx-4" />
                <AgentActionRow
                  icon={UserRound}
                  label={t("task.owner.takeBack")}
                  onPress={takeBack}
                  disabled={stop.isPending}
                />
              </>
            ) : null}
          </>
        ) : secretary ? (
          <>
            <AgentActionRow
              icon={Play}
              label={formatCopy(t("task.detail.agent.run"), {
                name: actionAgentName,
              })}
              onPress={handOverNow}
              disabled={run.isPending}
            />
            {TASK_EVENTS.map((event) => (
              <View key={event}>
                <View className="h-px bg-border mx-4" />
                <AgentActionRow
                  icon={Zap}
                  label={t(TASK_EVENT_MENU_KEYS[event])}
                  onPress={() => handOverOnEvent(event)}
                />
              </View>
            ))}
            <View className="h-px bg-border mx-4" />
            <AgentActionRow
              icon={RotateCw}
              label={t("task.owner.menuSchedule")}
              onPress={handOverSchedule}
            />
          </>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
}

export function TaskAutomationLine({
  task,
  liaoranOwned,
  enabled = true,
}: {
  task: Task;
  liaoranOwned: boolean;
  enabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const { data: rows = [] } = useAgentTasks(task.id);
  const activeRun = findActiveAgentRun(rows);
  const nextRun = useNextRunCountdown(
    task,
    enabled && liaoranOwned && !activeRun,
  );
  const lastRun = lastFinishedRun(rows);
  const lastRunRelativeTime = lastRun
    ? formatRelativeTime(lastRun.completedAt!, locale)
    : "";

  if (!liaoranOwned) return null;

  if (!task.dueDate) {
    return (
      <View className="mx-4 mt-2">
        <Text className="text-muted-foreground text-xs">
          {t(taskIdleStatusKey(task))}
        </Text>
      </View>
    );
  }

  if (!nextRun && !lastRun) return null;

  return (
    <View className="mx-4 mt-2 flex-row items-center gap-3 overflow-hidden">
      {nextRun && (
        <View className="min-w-0 flex-1 flex-row items-center gap-1">
          <UiIcon as={Clock3} className={nextRun.tone} size={12} />
          <Text
            className={cn("min-w-0 flex-1 text-xs tabular-nums", nextRun.tone)}
          >
            {nextRun.text}
          </Text>
        </View>
      )}
      {lastRun && (
        <Pressable
          onPress={() => openAgentTerminal(lastRun.id)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`${t("task.detail.agent.lastRun")} · ${t(AGENT_TASK_STATUS_LABEL_KEYS[lastRun.status])} · ${lastRunRelativeTime}`}
          className="min-w-0 flex-1 flex-row items-center gap-1"
        >
          <UiIcon
            as={lastRun.status === "completed" ? CheckCircle2 : XCircle}
            className={
              lastRun.status === "completed"
                ? "text-success-solid"
                : "text-destructive"
            }
            size={12}
          />
          <Text
            className="min-w-0 flex-1 text-muted-foreground text-xs tabular-nums"
            numberOfLines={1}
          >
            {t("task.detail.agent.lastRun")} · {lastRunRelativeTime}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
