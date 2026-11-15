import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";
import { isAiCreditBlockedRun } from "@liaoran/shared/agent/billing-block";
import { AiCreditBlock } from "../../../../../src/components/billing/ai-credit-block";
import {
  buildRunView,
  runHeaderSegments,
} from "@liaoran/shared/agent/run-view";
import {
  agentRunAwaitsComment,
  agentTaskStatusLabelKey,
} from "@liaoran/shared";
import { useLocalSearchParams } from "expo-router";
import {
  ArrowDown,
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
  type ScrollViewInstance,
  Text,
  TextInput,
  View,
  type ViewProps,
} from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useSpaceSnapshot } from "../../../../../src/stores/space-store";
import { tokens } from "../../../../../src/auth/tokens";
import { multilineInputStyle } from "../../../../../src/styles/text-metrics";
import {
  LivePlan,
  RunTurnRow,
} from "../../../../../src/components/agent-terminal-feed";
import { Icon as UiIcon } from "../../../../../src/components/ui/icon";
import { useI18n } from "../../../../../src/lib/i18n";
import { safeBack } from "../../../../../src/lib/navigation";
import { ReportAiRunButton } from "../../../../../src/components/report-ai-content";
import { useAgentTaskChat } from "../../../../../src/lib/use-agent-task-chat";
import { useAutoAckTaskOnMount } from "../../../../../src/lib/use-agent-review";
import { cn } from "../../../../../src/lib/utils";
import {
  TONE_CLASSES,
  type TokenClassNames,
} from "../../../../../src/styles/themes/classes";
import {
  useAgentTaskDetail,
  useStopAgentTask,
} from "../../../../../src/lib/use-agents";

interface StatusBadge {
  Icon: LucideIcon;
  classes: TokenClassNames;
}

const STATUS_BADGES: Record<string, StatusBadge> = {
  pending: {
    Icon: Loader2,
    classes: TONE_CLASSES.warning,
  },
  running: {
    Icon: Loader2,
    classes: TONE_CLASSES.warning,
  },
  discussion: {
    Icon: MessageCircle,
    classes: TONE_CLASSES.info,
  },
  completed: {
    Icon: CheckCircle2,
    classes: TONE_CLASSES.success,
  },
  failed: {
    Icon: XCircle,
    classes: TONE_CLASSES.danger,
  },

  stopped: {
    Icon: XCircle,
    classes: TONE_CLASSES.neutral,
  },
};

const WS_LABELS: Record<number, { classes: TokenClassNames; text: string }> = {
  0: { classes: TONE_CLASSES.warning, text: "connecting…" },
  2: { classes: TONE_CLASSES.warning, text: "closing…" },
  3: { classes: TONE_CLASSES.danger, text: "disconnected" },
};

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
  useAutoAckTaskOnMount(row?.taskId);

  const agentDisplayName =
    localizeDefaultAgentName(row?.agentName, t("brand.agentName")) ??
    t("brand.agentName");
  const messages = chat.messages;
  const isStreaming = chat.isStreaming;
  const creditBlocked = isAiCreditBlockedRun({
    error: row?.error,
    status: row?.status,
    isStreaming,
  });

  const stampCacheRef = useRef<Map<string, string>>(new Map());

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
        initialPlan: chat.historyContext?.plan,
      }),
    [agentDisplayName, messages, chat.historyContext?.plan, row?.taskId, stamp],
  );
  const hasActivity = runView.turns.some((turn) => turn.parts.length > 0);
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

  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const scrollPositionRef = useRef({ height: 0, top: 0, nearBottom: true });
  const isAwayFromBottom = useSharedValue(false);
  const historyAnchorRef = useRef<{
    height: number;
    top: number;
    firstId?: string;
  } | null>(null);

  function scrollToBottom() {
    historyAnchorRef.current = null;
    scrollPositionRef.current.nearBottom = true;
    isAwayFromBottom.value = false;
    scrollRef.current?.scrollToEnd({ animated: false });
  }

  async function handleLoadEarlier() {
    if (chat.isLoadingEarlier) return;
    const position = scrollPositionRef.current;
    historyAnchorRef.current = {
      height: position.height,
      top: position.top,
      firstId: messages[0]?.id,
    };
    position.nearBottom = false;
    isAwayFromBottom.value = true;
    const loaded = await chat.loadEarlier().catch(() => undefined);
    if (!loaded || loaded.messages[0]?.id === messages[0]?.id) {
      historyAnchorRef.current = null;
    }
  }

  const isWaitingReply = agentRunAwaitsComment({
    status: row?.status ?? "",
    kind: row?.kind ?? "",
  });

  function handleStop() {
    stop.mutate({ agentTaskId, taskId: row?.taskId ?? null });
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top"]}>
      <View className="flex-1">
        <AgentTerminalHeader
          agentName={agentDisplayName}
          status={row?.status}
          readyState={chat.readyState}
          isWaitingReply={isWaitingReply}
          onStop={handleStop}
          stopping={stop.isPending}
        />

        <ScrollView
          ref={scrollRef}
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingVertical: 16, paddingHorizontal: 16 }}
          scrollEventThrottle={16}
          onScroll={({ nativeEvent }) => {
            scrollPositionRef.current = {
              height: nativeEvent.contentSize.height,
              top: nativeEvent.contentOffset.y,
              nearBottom:
                nativeEvent.contentSize.height -
                  nativeEvent.contentOffset.y -
                  nativeEvent.layoutMeasurement.height <
                72,
            };
            if (!historyAnchorRef.current) {
              isAwayFromBottom.value = !scrollPositionRef.current.nearBottom;
            }
          }}
          onContentSizeChange={(_width, height) => {
            scrollPositionRef.current.height = height;
            const anchor = historyAnchorRef.current;
            if (anchor && messages[0]?.id !== anchor.firstId) {
              scrollRef.current?.scrollTo({
                y: anchor.top + height - anchor.height,
                animated: false,
              });
              historyAnchorRef.current = null;
            } else if (!anchor && scrollPositionRef.current.nearBottom) {
              scrollRef.current?.scrollToEnd({ animated: false });
            }
          }}
        >
          <View className="mx-auto w-full max-w-3xl pb-3">
            <ReportAiRunButton agentTaskId={agentTaskId} messages={messages} />
            {chat.hasEarlier && (
              <Pressable
                onPress={() => void handleLoadEarlier()}
                disabled={chat.isLoadingEarlier}
                className="min-h-11 mb-3 flex-row items-center justify-center gap-2 rounded-md active:bg-muted"
              >
                {chat.isLoadingEarlier && <ActivityIndicator size="small" />}
                <Text className="text-muted-foreground text-sm">
                  {t("terminal.loadEarlier")}
                </Text>
              </Pressable>
            )}
            {chat.isLoadingHistory && <ActivityIndicator className="my-3" />}
            {chat.historyError && (
              <Pressable
                onPress={() =>
                  void (chat.hasEarlier
                    ? handleLoadEarlier()
                    : chat.retryHistory())
                }
                className="min-h-11 mb-3 items-center justify-center"
              >
                <Text className="text-muted-foreground text-xs">
                  {t("terminal.historyFailed")} {t("terminal.retryHistory")}
                </Text>
              </Pressable>
            )}
            {hasActivity && headerSegments.length > 0 ? (
              <View className="mb-3 border-b border-border pb-2">
                <Text className="text-muted-foreground text-[11px] font-mono">
                  {headerSegments.join("  ·  ")}
                </Text>
              </View>
            ) : null}
            <LivePlan items={runView.plan} />
            {!hasActivity
              ? !creditBlocked && (
                  <TerminalEmptyState isStreaming={isStreaming} />
                )
              : runView.turns.map((turn, index) => (
                  <RunTurnRow
                    key={turn.key}
                    turn={turn}
                    active={
                      index === runView.turns.length - 1 &&
                      (isStreaming || row?.status === "running")
                    }
                  />
                ))}
            {creditBlocked && <AiCreditBlock />}
            {isStreaming && hasActivity && (
              <View className="px-4 py-2 flex-row items-center gap-2">
                <ActivityIndicator size="small" />
                <Text className="text-muted-foreground text-xs">
                  {t("terminal.working")}
                </Text>
              </View>
            )}
          </View>
        </ScrollView>

        <TerminalMessageInput
          key={agentTaskId}
          isAwayFromBottom={isAwayFromBottom}
          onJumpToLatest={scrollToBottom}
          onSend={(text) => {
            scrollToBottom();
            void chat.sendMessage({ text });
          }}
        />
      </View>
    </SafeAreaView>
  );
}

function TerminalEmptyState({ isStreaming }: { isStreaming: boolean }) {
  const { space } = useSpaceSnapshot();
  const { t } = useI18n();
  return (
    <View className="px-4 py-12 items-center">
      <Text className="text-muted-foreground text-sm text-center">
        {t(
          space?.role === "viewer"
            ? "spaces.readOnly"
            : isStreaming
              ? "terminal.waiting"
              : "terminal.inputHint",
        )}
      </Text>
    </View>
  );
}

function AgentTerminalHeader({
  agentName,
  status,
  readyState,
  isWaitingReply,
  onStop,
  stopping,
}: {
  agentName: string;
  status: string | undefined;
  readyState: number;
  isWaitingReply: boolean;
  onStop: () => void;
  stopping: boolean;
}) {
  const { t } = useI18n();
  const badge = status ? STATUS_BADGES[status] : undefined;
  const statusKey = status ? agentTaskStatusLabelKey(status) : null;
  const wsLabel = WS_LABELS[readyState];
  const isActive = status === "running" || status === "pending";
  const { space } = useSpaceSnapshot();
  const canStop = space?.role !== "viewer" && (isActive || isWaitingReply);

  return (
    <View className="flex-row items-center justify-between border-b border-border px-4 py-3">
      <Pressable
        onPress={() => safeBack("/(tabs)/today")}
        accessibilityRole="button"
        accessibilityLabel={t("task.detail.close")}
        hitSlop={8}
      >
        <UiIcon as={X} className="text-muted-foreground" size={22} />
      </Pressable>
      <View className="mx-3 min-w-0 flex-1 flex-row items-center gap-2">
        <UiIcon
          as={TerminalIcon}
          className="text-success-foreground"
          size={16}
        />
        <Text
          className="min-w-0 shrink text-base font-medium text-foreground"
          numberOfLines={1}
        >
          {agentName}
        </Text>
        {badge &&
          (isActive ? (
            <ActivityIndicator size="small" />
          ) : (
            <UiIcon as={badge.Icon} className={badge.classes.text} size={14} />
          ))}
        {badge && statusKey && (
          <Text className={cn("text-xs", badge.classes.text)} numberOfLines={1}>
            {t(statusKey)}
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
          onPress={onStop}
          disabled={stopping}
          accessibilityRole="button"
          hitSlop={8}
          className="min-h-9 flex-row items-center gap-1 rounded-full border border-border px-3 active:opacity-70"
          style={{ opacity: stopping ? 0.5 : 1 }}
        >
          <UiIcon as={Square} className="text-muted-foreground" size={12} />
          <Text className="text-xs text-muted-foreground">
            {t(isWaitingReply ? "common.cancel" : "terminal.stop")}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function JumpToLatest({
  visible,
  onPress,
}: {
  visible: SharedValue<boolean>;
  onPress: () => void;
}) {
  const { t } = useI18n();
  const style = useAnimatedStyle(() => ({ opacity: visible.value ? 1 : 0 }));
  const animatedProps = useAnimatedProps<ViewProps>(() => ({
    pointerEvents: visible.value ? "auto" : "none",
    accessibilityElementsHidden: !visible.value,
    importantForAccessibility: visible.value ? "auto" : "no-hide-descendants",
  }));
  return (
    <Animated.View
      className="absolute bottom-full right-4 mb-3"
      style={style}
      animatedProps={animatedProps}
    >
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={t("terminal.jumpToLatest")}
        className="min-h-11 flex-row items-center gap-2 rounded-full border border-border bg-card px-4 shadow-sm active:bg-muted"
      >
        <UiIcon as={ArrowDown} className="text-foreground" size={14} />
        <Text className="text-xs text-foreground">
          {t("terminal.jumpToLatest")}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

function TerminalMessageInput({
  onSend,
  isAwayFromBottom,
  onJumpToLatest,
}: {
  onSend: (text: string) => void;
  isAwayFromBottom: SharedValue<boolean>;
  onJumpToLatest: () => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  const insets = useSafeAreaInsets();
  const { space } = useSpaceSnapshot();

  function handleSend() {
    const text = draft.trim();
    if (!text) return;
    onSend(text);
    setDraft("");
  }

  if (space?.role === "viewer")
    return (
      <Text className="border-t border-border p-4 text-center text-muted-foreground text-sm">
        {t("spaces.readOnly")}
      </Text>
    );
  return (
    <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom }}>
      <JumpToLatest visible={isAwayFromBottom} onPress={onJumpToLatest} />
      <View
        className="flex-row items-end gap-2 border-t border-border bg-background px-3 pt-2"
        style={{ paddingBottom: Math.max(8, insets.bottom + 8) }}
      >
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={t("terminal.inputPlaceholder")}
          multiline
          className="flex-1 text-foreground bg-muted rounded-md px-3"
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
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("terminal.send")}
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
  );
}
