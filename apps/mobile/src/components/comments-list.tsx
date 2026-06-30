import {
  formatLocalDate,
  type CommentWithAuthor,
  type Task,
} from "@liaoran/shared";
import {
  getAgentDisplayName,
  localizeDefaultAgentName,
} from "@liaoran/shared/agent/display-name";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import { router } from "expo-router";
import { Send } from "lucide-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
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
import { useI18n } from "../lib/i18n";
import { MarkdownViewer } from "./markdown-viewer";
import { Icon as UiIcon } from "./ui/icon";

interface CommentsListProps {
  task: Task;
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

export function CommentsList({ task }: CommentsListProps) {
  const taskId = task.id;
  const { t } = useI18n();
  // useComments hydrates local comments on mount via the provider's
  // loaders.loadCommentsForTask (idempotent) and filters by taskId.
  const { data: comments } = useComments(taskId);
  const { data: agents = [] } = useAgents();
  const { data: agentTasks = [] } = useAgentTasks(taskId);
  const create = useCreateComment();
  const ask = useTaskDetailLiaoran();
  const runAgent = useRunAgent();
  const [draft, setDraft] = useState("");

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
    <View>
      {!comments || comments.length === 0 ? (
        <View className="px-4 py-3.5 border-b border-border">
          <Text className="text-muted-foreground text-base">
            {t("task.detail.noComments")}
          </Text>
        </View>
      ) : (
        comments.map((c: CommentWithAuthor) => (
          <View key={c.id} className="px-4 py-3.5 border-b border-border">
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
        ))
      )}

      <View className="px-4 py-3.5 border-b border-border">
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={removeDesktopShortcutHint(t("task.detail.addComment"))}
          multiline
          scrollEnabled={false}
          className="text-foreground text-base leading-6 rounded-lg border border-border bg-card px-3 py-2.5"
          style={{
            minHeight: 72,
            textAlignVertical: "top",
          }}
        />
        <View className="mt-2 flex-row items-center justify-between gap-3">
          {canTrigger ? (
            <Text
              className="text-muted-foreground text-xs flex-1"
              numberOfLines={2}
            >
              {t("task.detail.commentWakesAgent").replace(
                "{name}",
                commentAgentDisplayName,
              )}
            </Text>
          ) : (
            <View className="flex-1" />
          )}
          <Pressable
            onPress={submitComment}
            disabled={submitDisabled}
            accessibilityRole="button"
            accessibilityState={{ disabled: submitDisabled, busy: create.isPending }}
            accessibilityLabel={
              canTrigger
                ? t("task.detail.postAndRun").replace(
                    "{name}",
                    commentAgentDisplayName,
                  )
                : t("task.detail.post")
            }
            className="min-h-10 shrink-0 flex-row items-center rounded-full border border-primary/40 bg-primary px-3.5 py-2 active:opacity-80"
            style={{ opacity: submitDisabled ? 0.45 : 1 }}
          >
            {create.isPending || agentActionPending ? (
              <ActivityIndicator size="small" color="white" />
            ) : (
              <UiIcon as={Send} className="text-primary-foreground" size={15} />
            )}
            <Text
              className="text-primary-foreground text-sm font-medium ml-1.5"
              numberOfLines={1}
            >
              {t("task.detail.post")}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
