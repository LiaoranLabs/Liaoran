import { LiaoranIcon } from "./logo-mark";
import {
  composerWakeRunOptions,
  formatLocalDate,
  resolveCommentComposerWake,
  type Task,
} from "@liaoran/shared";
import {
  buildActivityTimeline,
  TIMELINE_VISIBLE_TAIL,
} from "@liaoran/shared/agent/activity-timeline";
import {
  getAgentDisplayName,
  localizeDefaultAgentName,
} from "@liaoran/shared/agent/display-name";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import {
  applyComposerTrigger,
  detectComposerTrigger,
  filterComposerCandidates,
  type ComposerTrigger,
} from "@liaoran/shared/util/composer-triggers";
import { router } from "expo-router";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Send,
  SquareSlash,
  Terminal as TerminalIcon,
  XCircle,
} from "lucide-react-native";
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Platform,
  Pressable,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import { useAgentTasks, useAgents, type useRunAgent } from "../lib/use-agents";
import { useComments, type useCreateComment } from "../lib/use-comments";
import { useWorkspaceSkills } from "../lib/use-workspace-skills";
import { useI18n } from "../lib/i18n";
import type { CommentDraft } from "../lib/comment-draft";
import { singleLineInputStyle } from "../styles/text-metrics";
import { MarkdownViewer } from "./markdown-viewer";
import { ReportAiContentButton } from "./report-ai-content";
import { Icon as UiIcon } from "./ui/icon";

const COMPOSER_INPUT_STYLE = singleLineInputStyle({
  height: 40,
  fontSize: 16,
  iosOpticalLift: 3,
});

export interface ReplyRequest {
  agentName: string;
}

interface CommentsListProps {
  task: Task;
  onReply?: (agentName: string) => void;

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

export const CommentsList = memo(function CommentsList({
  task,
  onReply,
  onJumpToLatest,
  onJumpToTop,
}: CommentsListProps) {
  const taskId = task.id;
  const { t } = useI18n();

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
          const replyAgent = agents.find(
            (agent) => agent.id === c.userId && !!agent.botConfig,
          );
          return (
            <View
              key={item.key}
              className="px-4 py-3.5 border-b border-hairline"
            >
              <View className="mb-1.5 flex-row items-center gap-2">
                {c.author?.isBot ? <LiaoranIcon size={18} /> : null}
                <Text className="text-foreground text-base font-medium">
                  {c.author?.isBot && c.author?.name
                    ? localizeDefaultAgentName(
                        c.author.name,
                        t("brand.agentName"),
                      )
                    : (c.author?.name ?? t("task.detail.unknownAuthor"))}
                </Text>
                {c.author?.isBot ? (
                  <Text className="rounded-full border border-info-border bg-info px-1.5 py-0.5 text-[10px] font-medium uppercase text-info-foreground">
                    {t("task.detail.botAuthor")}
                  </Text>
                ) : null}
                <Text className="text-muted-foreground text-sm">
                  {timeAgo(new Date(c.createdAt))}
                </Text>
                {replyAgent && onReply ? (
                  <Pressable
                    onPress={() => onReply(replyAgent.name)}
                    hitSlop={8}
                    className="ml-auto active:opacity-70"
                  >
                    <Text className="text-muted-foreground text-sm">
                      {t("task.detail.reply")}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              {looksLikeMarkdown(c.text) ? (
                <MarkdownViewer
                  text={c.text}
                  textClassName="text-foreground text-base leading-6"
                />
              ) : (
                <Text
                  selectable
                  className="text-foreground text-base leading-6"
                >
                  {c.text}
                </Text>
              )}
              {c.author?.isBot ? (
                <ReportAiContentButton commentId={c.id} />
              ) : null}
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
});

export function CommentComposerBar({
  task,
  draftStore,
  create,
  runAgent,
  replyTo,
  onReplyApplied,
}: {
  task: Task;
  draftStore: CommentDraft;
  create: ReturnType<typeof useCreateComment>;
  runAgent: ReturnType<typeof useRunAgent>;
  replyTo?: ReplyRequest | null;
  onReplyApplied: (request: ReplyRequest) => void;
}) {
  const draft = useSyncExternalStore(
    draftStore.subscribe,
    draftStore.getSnapshot,
    draftStore.getSnapshot,
  );
  const setDraft = draftStore.set;
  const taskId = task.id;
  const { t } = useI18n();
  const { data: agents = [] } = useAgents();
  const { data: agentTasks = [] } = useAgentTasks(taskId);
  const cursorRef = useRef(0);
  const inputRef = useRef<TextInputInstance>(null);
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

  const {
    commentAgent,
    canTrigger,
    resumeAgentTaskId,
    resumeAgentTaskStartedAt,
  } = resolveCommentComposerWake({
    agents,
    assigneeId: task.assigneeId,
    agentTasks,
  });
  const commentAgentDisplayName = commentAgent
    ? getAgentDisplayName(commentAgent, t("brand.agentName"))
    : "";
  const agentActionPending = runAgent.isPending;
  const submitDisabled =
    !draft.trim() || create.isPending || agentActionPending;

  const composerHint = canTrigger
    ? t("task.detail.commentWakesAgent").replace(
        "{name}",
        commentAgentDisplayName,
      )
    : null;

  useEffect(() => {
    if (!replyTo) return;
    cursorRef.current = draft.length;
    inputRef.current?.focus();
    onReplyApplied(replyTo);
  }, [draft, onReplyApplied, replyTo]);

  function submitComment() {
    const trimmed = draft.trim();
    if (!trimmed || create.isPending || agentActionPending) return;
    Keyboard.dismiss();
    create.mutate(
      { taskId, text: trimmed },
      {
        onSuccess: (comment) => {
          setDraft("");
          if (!canTrigger || !commentAgent) return;

          runAgent.mutate(
            {
              agentId: commentAgent.id,
              taskId,
              triggerCommentId: comment.id,
              triggerCommentText: trimmed,
              ...composerWakeRunOptions({
                resumeAgentTaskId,
                resumeAgentTaskStartedAt,
              }),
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
                as={trigger?.kind === "mention" ? LiaoranIcon : SquareSlash}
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
          ref={inputRef}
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
          style={COMPOSER_INPUT_STYLE}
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
