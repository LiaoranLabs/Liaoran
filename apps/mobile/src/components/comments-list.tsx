import { formatLocalDate, type Task } from "@liaoran/shared";
import {
  buildActivityTimeline,
  TIMELINE_VISIBLE_TAIL,
} from "@liaoran/shared/agent/activity-timeline";
import {
  getAgentDisplayName,
  localizeDefaultAgentName,
} from "@liaoran/shared/agent/display-name";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import { findMentionedAgent } from "@liaoran/shared/util/agent-mentions";
import {
  applyComposerTrigger,
  detectComposerTrigger,
  filterComposerCandidates,
  type ComposerTrigger,
} from "@liaoran/shared/util/composer-triggers";
import { router } from "expo-router";
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Send,
  SquareSlash,
  Terminal as TerminalIcon,
  XCircle,
} from "lucide-react-native";
import { useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  useAgentTasks,
  useAgents,
  useRunAgent,
  type AgentSummary,
  type AgentTaskRow,
} from "../lib/use-agents";
import { useTaskDetailLiaoran } from "../lib/use-auto-liaoran";
import { useComments, useCreateComment } from "../lib/use-comments";
import { useWorkspaceSkills } from "../lib/use-workspace-skills";
import { useI18n } from "../lib/i18n";
import { MarkdownViewer } from "./markdown-viewer";
import { Icon as UiIcon } from "./ui/icon";

interface CommentsListProps {
  task: Task;
  /** Page-scroll jumps supplied by the owner of the ScrollView. */
  onJumpToLatest?: () => void;
  onJumpToTop?: () => void;
}

function timeAgo(d: Date): string {
  const ms = Date.now() - d.getTime();
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  return formatLocalDate(d);
}

function isActiveAgentTask(row: AgentTaskRow): boolean {
  return (
    row.status === "pending" ||
    row.status === "running" ||
    row.status === "discussion"
  );
}

function isLiaoranAgent(agent: AgentSummary): boolean {
  return agent.botConfig?.persona === "liaoran";
}

function findLiaoranAgent(agents: AgentSummary[]): AgentSummary | undefined {
  return agents.find(isLiaoranAgent);
}

function removeDesktopShortcutHint(label: string): string {
  return label
    .replace(/\s*\(⌘\+Enter to post\)\s*$/, "")
    .replace(/\s*（⌘\+Enter 发送）\s*$/, "");
}

function openAgentTerminal(agentTaskId: string) {
  router.push({
    pathname: "/agents/tasks/[agentTaskId]/terminal",
    params: { agentTaskId },
  });
}

export function CommentsList({
  task,
  onJumpToLatest,
  onJumpToTop,
}: CommentsListProps) {
  const taskId = task.id;
  const { t } = useI18n();
  // useComments hydrates local comments on mount via the provider's
  // loaders.loadCommentsForTask (idempotent) and filters by taskId.
  const { data: comments } = useComments(taskId);
  const { data: agents = [] } = useAgents();
  const { data: agentTasks = [] } = useAgentTasks(taskId);

  const timeline = useMemo(
    () =>
      buildActivityTimeline({
        comments: comments ?? [],
        runs: agentTasks,
        agents,
        localizedLiaoranName: t("brand.agentName"),
        formatEventLabel: (labelKey, name) =>
          t(labelKey).replace("{name}", name),
      }),
    [comments, agentTasks, agents, t],
  );

  // Long threads collapse to the recent tail — conversation stays
  // anchored at the composer; one tap restores the full history.
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const visibleTimeline = historyExpanded
    ? timeline
    : timeline.slice(-TIMELINE_VISIBLE_TAIL);
  const hiddenCount = timeline.length - visibleTimeline.length;
  const isLongThread = timeline.length > TIMELINE_VISIBLE_TAIL;



  return (
    <View>
      {(hiddenCount > 0 || (isLongThread && onJumpToLatest)) && (
        <View className="flex-row items-center justify-center gap-4 border-b border-hairline px-4 py-2">
          {hiddenCount > 0 && (
            <Pressable
              onPress={() => setHistoryExpanded(true)}
              hitSlop={8}
              className="flex-row items-center gap-1 active:opacity-70"
            >
              <Text className="text-muted-foreground text-xs">
                {t("task.detail.timeline.showEarlier").replace(
                  "{count}",
                  String(hiddenCount),
                )}
              </Text>
            </Pressable>
          )}
          {isLongThread && onJumpToLatest && (
            <Pressable
              onPress={onJumpToLatest}
              hitSlop={8}
              className="flex-row items-center gap-1 active:opacity-70"
            >
              <UiIcon
                as={ChevronDown}
                className="text-muted-foreground"
                size={12}
              />
              <Text className="text-muted-foreground text-xs">
                {t("terminal.jumpToLatest")}
              </Text>
            </Pressable>
          )}
        </View>
      )}
      {timeline.length === 0 ? (
        <View className="px-4 py-3.5 border-b border-hairline">
          <Text className="text-muted-foreground text-base">
            {t("task.detail.noComments")}
          </Text>
        </View>
      ) : (
        visibleTimeline.map((item) => {
          if (item.type === "event") {
            return (
              <Pressable
                key={item.key}
                onPress={() =>
                  router.push({
                    pathname: "/agents/tasks/[agentTaskId]/terminal",
                    params: { agentTaskId: item.runId },
                  })
                }
                className="flex-row items-center justify-center gap-1.5 border-b border-hairline px-4 py-1.5 active:opacity-70"
              >
                <UiIcon
                  as={
                    item.icon === "failed"
                      ? XCircle
                      : item.icon === "completed"
                        ? CheckCircle2
                        : TerminalIcon
                  }
                  className={
                    item.icon === "failed"
                      ? "text-destructive"
                      : item.icon === "completed"
                        ? "text-success-solid"
                        : "text-muted-foreground"
                  }
                  size={12}
                />
                <Text className="text-muted-foreground text-xs">
                  {item.label} · {timeAgo(new Date(item.ts))}
                </Text>
              </Pressable>
            );
          }
          const c = item.comment;
          return (
          <View key={item.key} className="px-4 py-3.5 border-b border-hairline">
            <View className="flex-row items-baseline gap-2 mb-1.5">
              <Text className="text-foreground text-base font-medium">
                {c.author?.isBot && c.author?.name
                  ? localizeDefaultAgentName(c.author.name, t("brand.agentName"))
                  : c.author?.name ?? t("task.detail.unknownAuthor")}
              </Text>
              {c.author?.isBot ? (
                <Text className="rounded-full border border-info-border bg-info px-1.5 py-0.5 text-[10px] font-medium uppercase text-info-foreground">
                  {t("task.detail.botAuthor")}
                </Text>
              ) : null}
              <Text className="text-muted-foreground text-sm">
                {timeAgo(new Date(c.createdAt))}
              </Text>
            </View>
            {looksLikeMarkdown(c.text) ? (
              <MarkdownViewer
                text={c.text}
                textClassName="text-foreground text-base leading-6"
              />
            ) : (
              <Text className="text-foreground text-base leading-6">{c.text}</Text>
            )}
          </View>
          );
        })
      )}

      {isLongThread && onJumpToTop && (
        <Pressable
          onPress={onJumpToTop}
          hitSlop={8}
          className="flex-row items-center justify-center gap-1 border-b border-hairline px-4 py-2 active:opacity-70"
        >
          <UiIcon as={ChevronUp} className="text-muted-foreground" size={12} />
          <Text className="text-muted-foreground text-xs">
            {t("task.detail.timeline.backToTop")}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * Single-line comment bar pinned to the bottom of the task screen —
 * comments are demoted to a chat-style input while description owns the
 * content area. Mentions/skills keep their suggestion popup (rendered
 * ABOVE the bar) and posting keeps the agent wake-up / hand-over rules.
 */
export function CommentComposerBar({ task }: { task: Task }) {
  const taskId = task.id;
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  const { data: agentTasks = [] } = useAgentTasks(taskId);
  const create = useCreateComment();
  const ask = useTaskDetailLiaoran();
  const runAgent = useRunAgent();
  const [draft, setDraft] = useState("");
  // Cursor lives in a ref: RN fires onChangeText and onSelectionChange
  // as separate events per keystroke; only the detected trigger is
  // state, with a value-equality bail.
  const cursorRef = useRef(0);
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const { data: skills = [] } = useWorkspaceSkills();
  const runnableAgents = useMemo(
    () => agents.filter((agent) => !!agent.botConfig),
    [agents],
  );
  const suggestionSources = useMemo(
    () => ({
      mention: runnableAgents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: undefined as string | undefined,
      })),
      skill: skills.map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description as string | undefined,
      })),
    }),
    [runnableAgents, skills],
  );
  const suggestionCandidates = useMemo(() => {
    if (!trigger) return [];
    return filterComposerCandidates(
      suggestionSources[trigger.kind],
      trigger.query,
      (candidate) => candidate.name,
    );
  }, [trigger, suggestionSources]);

  function refreshTrigger(text: string) {
    const next = detectComposerTrigger(text, cursorRef.current);
    setTrigger((prev) =>
      prev?.start === next?.start &&
      prev?.kind === next?.kind &&
      prev?.query === next?.query
        ? prev
        : next,
    );
  }

  function pickSuggestion(name: string) {
    if (!trigger) return;
    const applied = applyComposerTrigger(
      draft,
      cursorRef.current,
      trigger,
      name,
    );
    setDraft(applied.text);
    cursorRef.current = applied.cursor;
    setTrigger(null);
  }

  const assignedAgent = task.assigneeId
    ? agents.find((agent) => agent.id === task.assigneeId)
    : undefined;
  const liaoran = findLiaoranAgent(agents);
  const commentAgent = assignedAgent ?? liaoran;
  const commentAgentDisplayName = commentAgent
    ? getAgentDisplayName(commentAgent, t("brand.agentName"))
    : "";
  const commentAgentBound = !!(
    commentAgent?.botConfig?.provider && commentAgent?.botConfig?.model
  );
  const activeRun = agentTasks.find(isActiveAgentTask);
  const canTrigger = !!commentAgent && commentAgentBound && !activeRun;
  const agentActionPending = ask.isPending || runAgent.isPending;
  const submitDisabled =
    !draft.trim() || create.isPending || agentActionPending;

  // Live composer preview: what will happen when this text posts. A
  // mention of another agent means a server-side hand-over.
  const liveMention = findMentionedAgent(draft, runnableAgents);
  const mentionHandsOver =
    !!liveMention && liveMention.id !== commentAgent?.id;
  const composerHint = mentionHandsOver
    ? t("task.detail.composer.handOver").replace("{name}", liveMention.name)
    : canTrigger
      ? t("task.detail.commentWakesAgent").replace(
          "{name}",
          commentAgentDisplayName,
        )
      : null;

  function submitComment() {
    const trimmed = draft.trim();
    if (!trimmed || create.isPending || agentActionPending) return;
    Keyboard.dismiss();
    create.mutate(
      { taskId, text: trimmed },
      {
        onSuccess: (comment) => {
          setDraft("");
          if (mentionHandsOver) return;
          if (!canTrigger || !commentAgent) return;

          if (isLiaoranAgent(commentAgent)) {
            ask.mutate(
              { taskId, triggerCommentId: comment.id },
              {
                onSuccess: (res) => openAgentTerminal(res.agentTaskId),
                onError: (err) => {
                  Alert.alert(
                    t("task.detail.comments"),
                    err instanceof Error ? err.message : "Couldn't wake agent.",
                  );
                },
              },
            );
            return;
          }

          runAgent.mutate(
            {
              agentId: commentAgent.id,
              taskId,
              triggerCommentId: comment.id,
            },
            {
              onSuccess: (res) => openAgentTerminal(res.id),
              onError: (err) => {
                Alert.alert(
                  t("task.detail.comments"),
                  err instanceof Error ? err.message : "Couldn't wake agent.",
                );
              },
            },
          );
        },
        onError: (err) => {
          Alert.alert(
            t("task.detail.comments"),
            err instanceof Error ? err.message : "Couldn't post comment.",
          );
        },
      },
    );
  }

  return (
    <View className="border-t border-hairline bg-background">
      {suggestionCandidates.length > 0 && (
        <View className="mx-3 mt-2 overflow-hidden rounded-lg border border-border bg-card">
          {suggestionCandidates.map((candidate, index) => (
            <Pressable
              key={candidate.id}
              onPress={() => pickSuggestion(candidate.name)}
              accessibilityRole="button"
              className={`flex-row items-center gap-2 px-3 py-2 active:bg-muted ${
                index < suggestionCandidates.length - 1
                  ? "border-b border-hairline"
                  : ""
              }`}
            >
              <UiIcon
                as={trigger?.kind === "mention" ? Bot : SquareSlash}
                className="text-muted-foreground"
                size={14}
              />
              <Text
                className="text-foreground text-sm font-medium"
                numberOfLines={1}
              >
                {candidate.name}
              </Text>
              {candidate.description ? (
                <Text
                  className="flex-1 text-muted-foreground text-xs"
                  numberOfLines={1}
                >
                  {candidate.description}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      )}
      {composerHint && draft.trim().length > 0 && (
        <Text
          className="px-4 pt-2 text-muted-foreground text-xs"
          numberOfLines={1}
        >
          {composerHint}
        </Text>
      )}
      <View className="flex-row items-center gap-2 px-3 py-2">
        <TextInput
          value={draft}
          onChangeText={(text) => {
            setDraft(text);
            refreshTrigger(text);
          }}
          onSelectionChange={(e) => {
            cursorRef.current = e.nativeEvent.selection.start;
            refreshTrigger(draft);
          }}
          onSubmitEditing={submitComment}
          returnKeyType="send"
          placeholder={removeDesktopShortcutHint(t("task.detail.addComment"))}
          className="min-w-0 flex-1 rounded-full border border-border bg-card px-3.5 text-foreground"
          multiline={false}
          // Vertical centering needs explicit metrics WITHOUT any
          // lineHeight: the text-base class carries leading-6, which
          // skews single-line placeholder/text on iOS. Font size lives
          // here so no line height ever applies; Android additionally
          // needs textAlignVertical.
          style={{
            height: 40,
            paddingTop: 0,
            // Slight optical lift: the glyph box sits low in a fixed-
            // height single-line input on iOS.
            paddingBottom: Platform.OS === "ios" ? 3 : 0,
            fontSize: 16,
            textAlignVertical: "center",
          }}
        />
        <Pressable
          onPress={submitComment}
          disabled={submitDisabled}
          accessibilityRole="button"
          accessibilityState={{
            disabled: submitDisabled,
            busy: create.isPending,
          }}
          accessibilityLabel={t("task.detail.post")}
          className="size-9 shrink-0 items-center justify-center rounded-full bg-primary active:opacity-80"
          style={{ opacity: submitDisabled ? 0.45 : 1 }}
        >
          {create.isPending || agentActionPending ? (
            <ActivityIndicator size="small" color="white" />
          ) : (
            <UiIcon as={Send} className="text-primary-foreground" size={15} />
          )}
        </Pressable>
      </View>
    </View>
  );
}
