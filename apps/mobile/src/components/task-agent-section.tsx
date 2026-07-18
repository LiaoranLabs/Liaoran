import {
  AGENT_TASK_STATUS_LABEL_KEYS,
  agentRunAwaitsComment,
  formatLocalDateTime,
  formatRecurrenceLabel,
  isActiveAgentTaskStatus,
  isAwaitingReviewTask,
  type Task,
} from "@liaoran/shared";
import {
  getAgentDisplayName,
  localizeDefaultAgentName,
} from "@liaoran/shared/agent/display-name";
import { router } from "expo-router";
import {
  CheckCircle2,
  MessageCircle,
  Play,
  RotateCw,
  Square,
  XCircle,
  type LucideIcon,
} from "lucide-react-native";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Icon as UiIcon } from "./ui/icon";
import { useAutoAckTaskOnMount } from "../lib/use-agent-review";
import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";
import { agentRunIndicator } from "@liaoran/shared/agent/run-indicator";
import { RUN_INDICATOR_ICONS } from "./agent-run-indicator";
import { TONE_CLASSES, type TokenClassNames } from "../styles/themes/classes";
import {
  useAgentTasks,
  useAgents,
  useRunAgent,
  useStopAgentTask,
  type AgentTaskRow,
} from "../lib/use-agents";

function relativeTime(when: string | Date | null | undefined): string {
  if (!when) return "just now";
  const d = when instanceof Date ? when : new Date(when);
  const diffMs = Date.now() - d.getTime();
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

function pickActiveRun(rows: AgentTaskRow[]): AgentTaskRow | undefined {
  return rows.find((r) => isActiveAgentTaskStatus(r.status));
}

interface StatusBadge {
  Icon: LucideIcon;
  classes: TokenClassNames;
}

// Open states render the shared run-indicator contract (queued waits
// with an hourglass — never a spinner); terminal states stay local.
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

/**
 * Top-of-detail banner. Renders either the active run's status + Stop
 * affordance, or a "Run @agent" button when an assignee is configured.
 * Mirrors web's AgentActivityBanner — but doubles as the run trigger,
 * since mobile doesn't auto-dispatch on comment submit yet.
 */
export function AgentActivityBanner({
  task,
  onReplyPress,
}: {
  task: Task;
  /** Discussion states jump here (the comment composer) — that's
   * where the reply actually goes; other states open the terminal. */
  onReplyPress?: () => void;
}) {
  const { t } = useI18n();
  const { data: rows = [] } = useAgentTasks(task.id);
  const { data: agents = [] } = useAgents();
  const run = useRunAgent();
  const stop = useStopAgentTask();

  const active = pickActiveRun(rows);
  const awaitingReview = isAwaitingReviewTask(task);
  const reviewRunId = task.agentLastRunId;
  useAutoAckTaskOnMount(awaitingReview ? task.id : null);

  const assignee = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : undefined;
  const agentBound = !!(
    assignee?.botConfig?.provider && assignee?.botConfig?.model
  );
  const assigneeDisplayName = assignee
    ? getAgentDisplayName(assignee, t("brand.agentName"))
    : null;

  if (active) {
    const badge = runStatusBadge(active.status);
    const isDiscussion = active.status === "discussion";
    // A run parked waiting for the user's reply is cancelled, not
    // force-stopped — mirror web's calmer "Cancel" wording there.
    const isWaitingReply = agentRunAwaitsComment({
      status: active.status,
      kind: active.kind,
    });
    const stopLabel = isWaitingReply ? t("common.cancel") : t("terminal.stop");
    const startedAt = active.startedAt ?? active.createdAt;
    const openTerminal = () =>
      router.push({
        pathname: "/agents/tasks/[agentTaskId]/terminal",
        params: { agentTaskId: active.id },
      });
    return (
      <Pressable
        onPress={
          isDiscussion && onReplyPress ? onReplyPress : openTerminal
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
              ? `@${localizeDefaultAgentName(active.agentName, t("brand.agentName"))}`
              : "Agent"} · {t(AGENT_TASK_STATUS_LABEL_KEYS[active.status])}
          </Text>
          <Text className="text-muted-foreground text-sm">
            {relativeTime(startedAt)}
          </Text>
        </View>
        <Pressable
          onPress={(e) => {
            // Don't bubble to the row's "open terminal" press.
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
          <Text className="text-muted-foreground text-sm ml-1">{stopLabel}</Text>
        </Pressable>
      </Pressable>
    );
  }

  if (awaitingReview && reviewRunId) {
    const touchedAt = task.agentLastTouchedAt
      ? relativeTime(task.agentLastTouchedAt)
      : "just now";
    const openTerminal = () =>
      router.push({
        pathname: "/agents/tasks/[agentTaskId]/terminal",
        params: { agentTaskId: reviewRunId },
      });

    return (
      <Pressable
        onPress={openTerminal}
        className="mx-4 mt-3 flex-row items-center rounded-md border border-review-border bg-review px-3.5 py-3 active:opacity-80"
      >
        <UiIcon
          as={CheckCircle2}
          className="text-review-foreground"
          size={16}
        />
        <View className="flex-1 ml-2 min-w-0">
          <Text
            className="text-review-foreground text-base font-medium"
            numberOfLines={1}
          >
            {t("task.detail.liaoran.reviewReady")}
          </Text>
          <Text className="text-review-foreground text-sm">
            {touchedAt}
          </Text>
        </View>
        <Text className="text-review-foreground text-sm font-medium underline">
          {t("terminal.open")}
        </Text>
      </Pressable>
    );
  }

  if (assignee) {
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
          {t("task.detail.agent.run")} @{assigneeDisplayName}
        </Text>
      </Pressable>
    );
  }

  return null;
}

/**
 * Slim automation strip for agent-assigned scheduled tasks — cadence,
 * next run time, last outcome. Mirrors web's TaskAutomationLine.
 */
export function TaskAutomationLine({ task }: { task: Task }) {
  const { t, locale } = useI18n();
  void locale;
  const { data: agents = [] } = useAgents();
  const { data: rows = [] } = useAgentTasks(task.id);

  const assignee = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : undefined;
  if (!assignee?.botConfig || !task.dueDate) return null;

  const lastRun = [...rows]
    .filter(
      (r) =>
        r.kind !== "agent-chat" &&
        (r.status === "completed" || r.status === "failed") &&
        r.completedAt,
    )
    .sort((a, b) => (a.completedAt! < b.completedAt! ? 1 : -1))[0];
  const recurrenceLabel = task.recurrence
    ? formatRecurrenceLabel(task.recurrence, t)
    : null;

  return (
    <View className="mx-4 mt-2 flex-row flex-wrap items-center gap-x-3 gap-y-1">
      <View className="flex-row items-center gap-1.5">
        <UiIcon as={RotateCw} className="text-muted-foreground" size={12} />
        <Text className="text-muted-foreground text-xs">
          {recurrenceLabel ? `${recurrenceLabel} · ` : ""}
          {t("task.detail.agent.nextRun")}{" "}
          {formatLocalDateTime(new Date(task.dueDate))}
        </Text>
      </View>
      {lastRun && (
        <Pressable
          onPress={() =>
            router.push({
              pathname: "/agents/tasks/[agentTaskId]/terminal",
              params: { agentTaskId: lastRun.id },
            })
          }
          hitSlop={8}
          className="flex-row items-center gap-1"
        >
          <Text className="text-muted-foreground text-xs">
            {t("task.detail.agent.lastRun")}
          </Text>
          <UiIcon
            as={lastRun.status === "completed" ? CheckCircle2 : XCircle}
            className={
              lastRun.status === "completed"
                ? "text-success-solid"
                : "text-destructive"
            }
            size={12}
          />
          <Text className="text-muted-foreground text-xs">
            {relativeTime(lastRun.completedAt)}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
