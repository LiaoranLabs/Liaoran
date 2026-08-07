import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";
import {
  buildRunView,
  runHeaderSegments,
} from "@liaoran/shared/agent/run-view";
import { agentRunAwaitsComment } from "@liaoran/shared";
import type { UIMessage } from "ai";
import { useLocalSearchParams } from "expo-router";
import {
  CheckCircle2,
  Loader2,
  type LucideIcon,
  MessageCircle,
  Send,
  Square,
  Terminal as TerminalIcon,
  X,
  XCircle,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { tokens } from "../../../../src/auth/tokens";
import { multilineInputStyle } from "../../../../src/styles/text-metrics";
import {
  LivePlan,
  RunPartRow,
} from "../../../../src/components/agent-terminal-feed";
import { Icon as UiIcon } from "../../../../src/components/ui/icon";
import { useI18n } from "../../../../src/lib/i18n";
import { safeBack } from "../../../../src/lib/navigation";
import { useAgentTaskChat } from "../../../../src/lib/use-agent-task-chat";
import { useAutoAckTaskOnMount } from "../../../../src/lib/use-agent-review";
import { cn } from "../../../../src/lib/utils";
import { TONE_CLASSES, type TokenClassNames } from "../../../../src/styles/themes/classes";
import {
  useAgentTaskDetail,
  useStopAgentTask,
} from "../../../../src/lib/use-agents";

interface StatusBadge {
  Icon: LucideIcon;
  classes: TokenClassNames;
  label: string;
  animate: boolean;
}

const STATUS_BADGES: Record<string, StatusBadge> = {
  pending: { Icon: Loader2, classes: TONE_CLASSES.warning, label: "Queued", animate: true },
  running: { Icon: Loader2, classes: TONE_CLASSES.warning, label: "Running", animate: true },
  discussion: {
    Icon: MessageCircle,
    classes: TONE_CLASSES.info,
    label: "In discussion",
    animate: false,
  },
  completed: {
    Icon: CheckCircle2,
    classes: TONE_CLASSES.success,
    label: "Done",
    animate: false,
  },
  failed: { Icon: XCircle, classes: TONE_CLASSES.danger, label: "Failed", animate: false },
  // Deliberate user cancel — neutral, never the failure red.
  stopped: {
    Icon: XCircle,
    classes: TONE_CLASSES.neutral,
    label: "Stopped",
    animate: false,
  },
};

// readyState: 0=CONNECTING, 1=OPEN, 2=CLOSING, 3=CLOSED. 1 renders no
// chip — only off-OPEN states need surfacing.
const WS_LABELS: Record<number, { classes: TokenClassNames; text: string }> = {
  0: { classes: TONE_CLASSES.warning, text: "connecting…" },
  2: { classes: TONE_CLASSES.warning, text: "closing…" },
  3: { classes: TONE_CLASSES.danger, text: "disconnected" },
};

const EMPTY_MESSAGES: UIMessage[] = [];

export default function AgentTerminalRoute() {
  const params = useLocalSearchParams<{ agentTaskId: string }>();
  const agentTaskId = params.agentTaskId;

  const [accessToken, setAccessToken] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void tokens.getAccessToken().then((t) => {
      if (!cancelled) setAccessToken(t);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!accessToken) {
    return (
      <SafeAreaView className="flex-1 bg-background items-center justify-center">
        <ActivityIndicator />
      </SafeAreaView>
    );
  }
  return <AgentTerminal agentTaskId={agentTaskId} accessToken={accessToken} />;
}

function AgentTerminal({
  agentTaskId,
  accessToken,
}: {
  agentTaskId: string;
  accessToken: string;
}) {
  const chat = useAgentTaskChat(agentTaskId, accessToken);
  const { data: row } = useAgentTaskDetail(agentTaskId);
  const stop = useStopAgentTask();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  useAutoAckTaskOnMount(row?.taskId);

  const agentDisplayName =
    localizeDefaultAgentName(row?.agentName, t("brand.agentName")) ??
    t("brand.agentName");
  const messages = (chat?.messages ?? EMPTY_MESSAGES) as UIMessage[];
  const isStreaming =
    chat?.status === "streaming" || chat?.status === "submitted";
  const wsLabel = chat.readyState === 1 ? null : WS_LABELS[chat.readyState];

  const stampCacheRef = useRef<Map<string, string>>(new Map());
  // Drop the cache when switching runs so its keys never outlive a
  // terminal session.
  useEffect(() => {
    stampCacheRef.current = new Map();
  }, [agentTaskId]);
  const stamp = useCallback((key: string) => {
    const cache = stampCacheRef.current;
    let value = cache.get(key);
    if (!value) {
      value = new Date().toISOString();
      cache.set(key, value);
    }
    return value;
  }, []);

  const runView = useMemo(
    () =>
      buildRunView(messages, stamp, {
        agentName: agentDisplayName,
        taskId: row?.taskId ?? null,
        initialWorkspaceBinding: {
          projectId: row?.workspaceProjectId ?? null,
          projectName: row?.workspaceProjectName ?? null,
        },
      }),
    [
      agentDisplayName,
      messages,
      row?.taskId,
      row?.workspaceProjectId,
      row?.workspaceProjectName,
      stamp,
    ],
  );
  const parts = runView.parts;
  const headerSegments = useMemo(
    () =>
      runHeaderSegments({
        kind: row?.kind,
        startedAt: row?.startedAt,
        completedAt: row?.completedAt,
        createdAt: row?.createdAt,
        projectName: row?.workspaceProjectName,
      }),
    [
      row?.kind,
      row?.startedAt,
      row?.completedAt,
      row?.createdAt,
      row?.workspaceProjectName,
    ],
  );

  const [draft, setDraft] = useState("");
  const scrollRef = useRef<ScrollView | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 32);
    return () => clearTimeout(t);
    // Depend on parts (not just .length) so the feed keeps following a
    // streaming reply that grows the last part's text without adding
    // new parts.
  }, [parts, isStreaming]);

  function handleSend() {
    const text = draft.trim();
    if (!text) return;
    chat.sendMessage({ text });
    setDraft("");
  }

  const isWaitingReply = agentRunAwaitsComment({
    status: row?.status ?? "",
    kind: row?.kind ?? "",
  });
  const stopLabel = isWaitingReply ? "Cancel" : "Stop";

  function handleStop() {
    if (!agentTaskId) return;
    stop.mutate({ agentTaskId, taskId: row?.taskId ?? null });
  }

  const badge = row?.status ? STATUS_BADGES[row.status] : undefined;
  // "discussion" (waiting for the user's reply) stays closable too —
  // Cancel concludes the parked run as "completed" server-side.
  const canStop =
    row?.status === "running" || row?.status === "pending" || isWaitingReply;

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top"]}>
      <View className="flex-1">
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable onPress={() => safeBack("/(tabs)/today")} hitSlop={8}>
            <UiIcon as={X} className="text-muted-foreground" size={22} />
          </Pressable>
          <View className="flex-1 mx-3 flex-row items-center gap-2 min-w-0">
            <UiIcon as={TerminalIcon} className="text-success-foreground" size={16} />
            <Text
              className="text-foreground text-base font-mono"
              numberOfLines={1}
            >
              {agentDisplayName}
            </Text>
            {badge &&
              (badge.animate ? (
                <ActivityIndicator size="small" />
              ) : (
                <UiIcon as={badge.Icon} className={badge.classes.text} size={14} />
              ))}
            {badge && (
              <Text
                className={cn("text-xs", badge.classes.text)}
                numberOfLines={1}
              >
                {badge.label}
              </Text>
            )}
            {wsLabel && (
              <Text
                className={cn("text-xs", wsLabel.classes.text)}
                numberOfLines={1}
              >
                · {wsLabel.text}
              </Text>
            )}
          </View>
          {canStop && (
            <Pressable
              onPress={handleStop}
              disabled={stop.isPending}
              hitSlop={8}
              className="flex-row items-center gap-1 rounded-full border border-border px-2 py-1 active:opacity-70"
              style={{ opacity: stop.isPending ? 0.5 : 1 }}
            >
              <UiIcon as={Square} className="text-muted-foreground" size={12} />
              <Text className="text-muted-foreground text-xs">{stopLabel}</Text>
            </Pressable>
          )}
        </View>

        <ScrollView
          ref={scrollRef}
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingVertical: 8, paddingHorizontal: 8 }}
        >
          {parts.length > 0 && headerSegments.length > 0 ? (
            <View className="mb-3 border-b border-border pb-2">
              <Text className="text-muted-foreground text-[11px] font-mono">
                {headerSegments.join("  ·  ")}
              </Text>
            </View>
          ) : null}
          <LivePlan items={runView.plan} />
          {parts.length === 0 ? (
            <View className="px-4 py-12 items-center">
              <Text className="text-muted-foreground text-sm text-center">
                {isStreaming
                  ? "Waiting for activity…"
                  : "No activity yet. Send a message to begin."}
              </Text>
            </View>
          ) : (
            parts.map((part) => <RunPartRow key={part.key} part={part} />)
          )}
          {isStreaming && parts.length > 0 && (
            <View className="px-4 py-2 flex-row items-center gap-2">
              <ActivityIndicator size="small" />
              <Text className="text-muted-foreground text-xs">streaming…</Text>
            </View>
          )}
        </ScrollView>

        <KeyboardStickyView
          offset={{ closed: 0, opened: insets.bottom }}
        >
          <View
            className="flex-row items-end gap-2 border-t border-border bg-background px-3 pt-2"
            style={{ paddingBottom: Math.max(8, insets.bottom + 8) }}
          >
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Send a message…"
              multiline
              className="flex-1 text-foreground bg-muted/15 rounded-md px-3"
              style={{
                ...multilineInputStyle({
                  fontSize: 15,
                  lineHeight: 20,
                  align: "center",
                }),
                paddingVertical: 8,
                maxHeight: 160,
                minHeight: 36,
              }}
              editable={!!agentTaskId}
            />
            <Pressable
              onPress={handleSend}
              disabled={!draft.trim()}
              hitSlop={8}
              className="rounded-md bg-primary px-3 active:opacity-80"
              style={{
                height: 36,
                alignItems: "center",
                justifyContent: "center",
                opacity: draft.trim() ? 1 : 0.4,
              }}
            >
              <UiIcon as={Send} className="text-primary-foreground" size={16} />
            </Pressable>
          </View>
        </KeyboardStickyView>
      </View>
    </SafeAreaView>
  );
}
