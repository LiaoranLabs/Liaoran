import type { Task } from "@liaoran/shared";
import { router } from "expo-router";
import {
  CheckCircle2,
  Loader2,
  MessageCircle,
  Play,
  Square,
  XCircle,
  type LucideIcon,
} from "lucide-react-native";
import { useMemo } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useThemeColors } from "../styles/themes/use-theme-colors";
import { STATUS_COLORS } from "../styles/themes/colors";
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
  return rows.find(
    (r) =>
      r.status === "pending" ||
      r.status === "running" ||
      r.status === "discussion",
  );
}

interface StatusBadge {
  Icon: LucideIcon;
  color: string;
  label: string;
}

const RUN_STATUS_BADGE: Record<AgentTaskRow["status"], StatusBadge> = {
  pending: { Icon: Loader2, color: STATUS_COLORS.neutral.fg, label: "Queued" },
  running: { Icon: Loader2, color: STATUS_COLORS.warning.fg, label: "Running" },
  discussion: { Icon: MessageCircle, color: STATUS_COLORS.info.fg, label: "In discussion" },
  completed: { Icon: CheckCircle2, color: STATUS_COLORS.success.fg, label: "Done" },
  failed: { Icon: XCircle, color: STATUS_COLORS.danger.fg, label: "Failed" },
};

/**
 * Top-of-detail banner. Renders either the active run's status + Stop
 * affordance, or a "Run @agent" button when an assignee is configured.
 * Mirrors web's AgentActivityBanner — but doubles as the run trigger,
 * since mobile doesn't auto-dispatch on comment submit yet.
 */
export function AgentActivityBanner({ task }: { task: Task }) {
  const c = useThemeColors();
  const { data: rows = [] } = useAgentTasks(task.id);
  const { data: agents = [] } = useAgents();
  const run = useRunAgent();
  const stop = useStopAgentTask();

  const active = pickActiveRun(rows);
  const assignee = task.assigneeId
    ? agents.find((a) => a.id === task.assigneeId)
    : undefined;
  const agentBound = !!(
    assignee?.botConfig?.provider && assignee?.botConfig?.model
  );

  if (active) {
    const badge = RUN_STATUS_BADGE[active.status];
    const isDiscussion = active.status === "discussion";
    const startedAt = active.startedAt ?? active.createdAt;
    const openTerminal = () =>
      router.push({
        pathname: "/agents/tasks/[agentTaskId]/terminal",
        params: { agentTaskId: active.id },
      });
    return (
      <Pressable
        onPress={openTerminal}
        className="flex-row items-center mx-4 mt-3 rounded-md border px-3 py-2 active:opacity-80"
        style={{
          borderColor: isDiscussion
            ? STATUS_COLORS.info.border
            : STATUS_COLORS.warning.border,
          backgroundColor: isDiscussion
            ? STATUS_COLORS.info.bg
            : STATUS_COLORS.warning.bg,
        }}
      >
        {isDiscussion ? (
          <MessageCircle color={badge.color} size={14} />
        ) : (
          <ActivityIndicator color={badge.color} size="small" />
        )}
        <View className="flex-1 ml-2 min-w-0">
          <Text
            className="text-sm font-medium"
            style={{ color: badge.color }}
            numberOfLines={1}
          >
            {active.agentName ? `@${active.agentName}` : "Agent"} · {badge.label}
          </Text>
          <Text className="text-muted-foreground text-xs">
            started {relativeTime(startedAt)}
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
          className="flex-row items-center rounded-full border border-border bg-background px-2 py-1 active:opacity-70"
          style={{ opacity: stop.isPending ? 0.5 : 1 }}
        >
          <Square color={c.mutedForeground} size={12} />
          <Text className="text-muted-foreground text-xs ml-1">Stop</Text>
        </Pressable>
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
        className="flex-row items-center mx-4 mt-3 rounded-md border border-primary/40 bg-primary/10 px-3 py-2 active:opacity-80"
        style={{ opacity: agentBound && !run.isPending ? 1 : 0.5 }}
      >
        {run.isPending ? (
          <ActivityIndicator color={c.primary} size="small" />
        ) : (
          <Play color={c.primary} size={14} />
        )}
        <Text className="text-primary text-sm font-medium ml-2">
          Run @{assignee.name}
        </Text>
        {!agentBound && (
          <Text className="text-muted-foreground text-xs ml-2">
            (no provider/model)
          </Text>
        )}
      </Pressable>
    );
  }

  return null;
}

/**
 * Run history for a task — newest first. Mirrors web's AgentRunsSection.
 * Tapping a row is currently a no-op; the terminal/transcript phase
 * will wire row press to open the live transcript drawer.
 */
export function AgentRunsList({ task }: { task: Task }) {
  const { data: rows = [] } = useAgentTasks(task.id);
  const { data: agents = [] } = useAgents();

  const sorted = useMemo(
    () =>
      [...rows].sort((a, b) => {
        if (a.createdAt < b.createdAt) return 1;
        if (a.createdAt > b.createdAt) return -1;
        return 0;
      }),
    [rows],
  );

  if (sorted.length === 0) return null;

  return (
    <View>
      <View className="px-4 py-2 border-b border-border">
        <Text className="text-muted-foreground text-sm">Agent runs</Text>
      </View>
      {sorted.map((row) => {
        const agent = agents.find((a) => a.id === row.agentId);
        const name = row.agentName ?? agent?.name ?? row.kind;
        const badge = RUN_STATUS_BADGE[row.status];
        const Icon = badge.Icon;
        const isAnimating =
          row.status === "running" || row.status === "pending";
        const when = row.startedAt ?? row.createdAt;
        return (
          <Pressable
            key={row.id}
            onPress={() =>
              router.push({
                pathname: "/agents/tasks/[agentTaskId]/terminal",
                params: { agentTaskId: row.id },
              })
            }
            className="flex-row items-center px-4 py-2 border-b border-border/60 active:bg-muted/20"
          >
            {isAnimating ? (
              <ActivityIndicator color={badge.color} size="small" />
            ) : (
              <Icon color={badge.color} size={14} />
            )}
            <View className="flex-1 ml-3 min-w-0">
              <Text className="text-foreground text-sm" numberOfLines={1}>
                {name}
              </Text>
              <Text
                className="text-muted-foreground text-xs"
                numberOfLines={1}
              >
                {badge.label} · {relativeTime(when)}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
