import {
  ArrowDown,
  Loader2,
  MessageCircle,
  SendHorizonal,
  Square,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";
import { agentRunAwaitsComment } from "@liaoran/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  useAgentTaskDetail,
  useStopAgentTask,
} from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";
import { useAgentTaskChat } from "@/hooks/use-agent-task-chat";
import { isNearBottom } from "./agent-task-log-feed.helpers";
import { buildRunView } from "@liaoran/shared/agent/run-view";
import { LivePlan, RunFeed, RunHeader } from "./run-feed";

/** First line of a plan-gate blocked tool result (see the cloud's
 * plan-gated-tools.ts). Rendered as an upgrade card instead of the raw
 * model-facing directive text. */
interface AgentTaskLogFeedProps {
  agentTaskId: string;
  /** Show the composer when the run is active (status: running/pending). */
  showInput?: boolean;
  /** Show the composer when the run is finished (sends a new turn). */
  allowChatAgain?: boolean;
  className?: string;
  defaultToolExpanded?: boolean;
  showJumpToEnd?: boolean;
}

export function AgentTaskLogFeed({
  agentTaskId,
  showInput = false,
  allowChatAgain = false,
  className = "",
  defaultToolExpanded = false,
  showJumpToEnd = false,
}: AgentTaskLogFeedProps) {
  const { t } = useI18n();
  const { messages, isStreaming, sendMessage, stop: stopChat } =
    useAgentTaskChat(agentTaskId);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputAgentTaskIdRef = useRef(agentTaskId);
  const [inputValue, setInputValue] = useState("");
  const [isAwayFromBottom, setIsAwayFromBottom] = useState(false);

  // Stable timestamp cache — first time we see a key (message id + part
  // index + role), record the wall clock; on subsequent renders return
  // the cached value. Without this every streaming chunk would refresh
  // the displayed time on every prior entry.
  const stampCacheRef = useRef<Map<string, string>>(new Map());
  const stamp = useCallback((key: string) => {
    const cache = stampCacheRef.current;
    let value = cache.get(key);
    if (!value) {
      value = new Date().toISOString();
      cache.set(key, value);
    }
    return value;
  }, []);

  const { data: detail } = useAgentTaskDetail(agentTaskId);
  const status = detail?.status;
  const taskId = detail?.taskId ?? null;
  const stop = useStopAgentTask();
  const dbActive = status === "running" || status === "pending";
  // The DB row reaches "completed" when LiaoranTaskAgent's onChatResponse
  // fires, which can lag a beat behind the live chunk stream. Treat the
  // run as active while either side says so.
  const isActive = dbActive || isStreaming;
  // A task-bound run parked in "discussion" (waiting for the user's
  // reply) stays closable — Cancel concludes it as "completed"
  // server-side. agent-chat is excluded: discussion is its normal open
  // state and closing goes through the explicit End-chat button.
  const isWaitingReply = agentRunAwaitsComment({
    status: status ?? "",
    kind: detail?.kind ?? "",
  });
  // One boolean drives everything cancel-related: button visibility
  // (with isActive), label, and the calm non-destructive styling.
  const stopLabel = isWaitingReply ? t("common.cancel") : t("terminal.stop");

  if (inputAgentTaskIdRef.current !== agentTaskId) {
    inputAgentTaskIdRef.current = agentTaskId;
    setInputValue("");
  }

  // The composer routes through chat.sendMessage in all cases. During
  // an active turn Think queues the new message into the next inference
  // step (messageConcurrency: "queue"); after a turn it triggers a
  // fresh turn on the same DO. Never disable the input while streaming
  // — steering a running agent is the whole point, and isStreaming is
  // true for the entire turn (observers get the server's streaming
  // state too since the agents-SDK alignment).
  const canSend = (showInput || allowChatAgain) && !!agentTaskId;
  const showComposer = canSend;
  const localizedAgentName = t("brand.agentName");
  const agentDisplayName = localizeDefaultAgentName(
    detail?.agentName,
    localizedAgentName,
  );

  // Single ordered walk over /get-messages output. Every renderable row
  // (user bubble, agent comment bubble, assistant text, tool block)
  // comes from this one pass — no cross-stream merge, no timestamp sort.
  // Single ordered walk over /get-messages → the unified RunView both
  // web and mobile render. Seed with the run's currently effective
  // workspace binding; the walk overwrites it on the first
  // set_workspace result.
  const runView = useMemo(
    () =>
      buildRunView(messages, stamp, {
        agentName: agentDisplayName ?? "agent",
        taskId,
        initialWorkspaceBinding: {
          projectId: detail?.workspaceProjectId ?? null,
          projectName: detail?.workspaceProjectName ?? null,
        },
      }),
    [
      agentDisplayName,
      detail?.workspaceProjectId,
      detail?.workspaceProjectName,
      messages,
      stamp,
      taskId,
    ],
  );
  const totalCount = runView.parts.length;

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    setIsAwayFromBottom(false);
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setIsAwayFromBottom(!isNearBottom(el));
  }, []);

  // Auto-scroll on new entries unless the user scrolled up.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (isAwayFromBottom) return;
    el.scrollTop = el.scrollHeight;
  }, [isAwayFromBottom, totalCount, status]);

  useEffect(() => {
    if (showComposer && inputRef.current) {
      inputRef.current.focus();
    }
  }, [showComposer]);

  function handleSend() {
    const text = inputValue.trim();
    if (!text || !canSend) return;
    void sendMessage({ text });
    setInputValue("");
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (isImeComposing(e)) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <div className={`relative flex min-h-0 flex-col overflow-hidden ${className}`.trim()}>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-3 font-mono text-sm leading-relaxed"
      >
        {runView.parts.length > 0 && (
          <RunHeader
            kind={detail?.kind}
            startedAt={detail?.startedAt}
            completedAt={detail?.completedAt}
            createdAt={detail?.createdAt}
            projectName={detail?.workspaceProjectName}
          />
        )}
        <LivePlan items={runView.plan} />
        <RunFeed
          parts={runView.parts}
          status={status}
          errorText={detail?.error}
        />
        {runView.parts.length === 0 && canSend && (
          <p className="mt-2 text-center font-mono text-xs text-tool-muted">
            {t("terminal.inputHint")}
          </p>
        )}
      </div>

      {showJumpToEnd && isAwayFromBottom && (
        <div
          className={`pointer-events-none absolute right-4 z-10 ${
            showComposer ? "bottom-19" : "bottom-4"
          }`}
        >
          <Button
            type="button"
            size="sm"
            className="pointer-events-auto h-8 gap-1.5 rounded-full border border-terminal-floating-border bg-terminal-floating px-3 text-xs text-terminal-floating-foreground shadow-lg hover:bg-terminal-floating-hover"
            onClick={() => scrollToBottom()}
          >
            <ArrowDown className="h-3.5 w-3.5" />
            {t("terminal.jumpToLatest")}
          </Button>
        </div>
      )}

      {showComposer && (
        <div className="shrink-0 border-t border-border bg-card px-4 py-3">
          {isActive || isWaitingReply ? (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {status === "running" && (
                <Badge variant="default" className="gap-1 font-mono text-xs">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  running
                </Badge>
              )}
              {status === "pending" && (
                <Badge variant="outline" className="gap-1 font-mono text-xs">
                  pending
                </Badge>
              )}
              {isWaitingReply && (
                <Badge variant="outline" className="gap-1 font-mono text-xs">
                  <MessageCircle className="h-3 w-3" />
                  {t("agentTask.status.discussion")}
                </Badge>
              )}
              <Button
                // Cancelling a parked "waiting for reply" run is a
                // calm, expected action — not the red emergency brake
                // that interrupting a live inference is.
                variant={isWaitingReply ? "outline" : "destructive"}
                size="sm"
                className="h-7 gap-1.5 font-mono text-xs sm:ml-auto"
                onClick={() => {
                  // stopChat() aborts the WS stream client-side; the
                  // mutation flips the DB row off "running" so the
                  // status badge stops lying. The /stop route handles
                  // taskless runs (chats) — drop the previous taskId
                  // guard which silently no-op'd this for agent-chat.
                  stopChat();
                  stop.mutate({ agentTaskId, taskId: taskId ?? null });
                }}
                disabled={stop.isPending}
              >
                <Square className="h-3 w-3" />
                {stop.isPending ? t("terminal.stopping") : stopLabel}
              </Button>
            </div>
          ) : (
            <p className="mb-2 font-mono text-xs text-tool-muted">
              {t("terminal.chatAgainHint")}
            </p>
          )}
          <div className="relative flex items-center gap-2">
            <span className="select-none font-mono text-sm text-terminal-accent">
              {">"}
            </span>
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                isActive
                  ? t("terminal.inputPlaceholder")
                  : t("terminal.chatAgainPlaceholder")
              }
              className="flex-1 bg-transparent font-mono text-sm text-tool-foreground outline-none placeholder:text-tool-muted"
            />
            <Button
              variant="ghost"
              size="icon-xs"
              className="text-terminal-accent hover:text-terminal-command"
              onClick={handleSend}
              disabled={!inputValue.trim()}
            >
              <SendHorizonal className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
