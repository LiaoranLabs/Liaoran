import {
  ArrowDown,
  Loader2,
  MessageCircle,
  SendHorizonal,
  Square,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";
import { agentRunAwaitsComment } from "@liaoran/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAgentTaskDetail, useStopAgentTask } from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";
import { useAgentTaskChat } from "@/hooks/use-agent-task-chat";
import { isNearBottom } from "./agent-task-log-feed.helpers";
import { buildRunView } from "@liaoran/shared/agent/run-view";
import { LivePlan, RunFeed, RunHeader } from "./run-feed";

interface AgentTaskLogFeedProps {
  agentTaskId: string;

  showInput?: boolean;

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
  const {
    messages,
    isStreaming,
    sendMessage,
    stop: stopChat,
    historyContext,
    hasEarlier,
    isLoadingHistory,
    isLoadingEarlier,
    historyError,
    loadEarlier,
    retryHistory,
  } = useAgentTaskChat(agentTaskId);

  const scrollRef = useRef<HTMLDivElement>(null);
  const historyAnchorRef = useRef<{
    height: number;
    top: number;
    firstId?: string;
  } | null>(null);
  const [isAwayFromBottom, setIsAwayFromBottom] = useState(false);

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

  const isActive = dbActive || isStreaming;

  const isWaitingReply = agentRunAwaitsComment({
    status: status ?? "",
    kind: detail?.kind ?? "",
  });

  const stopLabel = isWaitingReply ? t("common.cancel") : t("terminal.stop");

  const showComposer = (showInput || allowChatAgain) && !!agentTaskId;
  const localizedAgentName = t("brand.agentName");
  const agentDisplayName = localizeDefaultAgentName(
    detail?.agentName,
    localizedAgentName,
  );

  const runView = useMemo(
    () =>
      buildRunView(messages, stamp, {
        agentName: agentDisplayName ?? "agent",
        taskId,
        initialPlan: historyContext?.plan,
        initialWorkspaceBinding: historyContext?.workspaceBinding ?? {
          projectId: detail?.workspaceProjectId ?? null,
          projectName: detail?.workspaceProjectName ?? null,
        },
      }),
    [
      agentDisplayName,
      detail?.workspaceProjectId,
      detail?.workspaceProjectName,
      messages,
      historyContext,
      stamp,
      taskId,
    ],
  );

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

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (isAwayFromBottom || historyAnchorRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [isAwayFromBottom, runView.parts, status]);

  useLayoutEffect(() => {
    const anchor = historyAnchorRef.current;
    const el = scrollRef.current;
    if (!anchor || !el) return;
    if (messages[0]?.id !== anchor.firstId) {
      el.scrollTop = anchor.top + el.scrollHeight - anchor.height;
      historyAnchorRef.current = null;
    } else if (!isLoadingEarlier) {
      historyAnchorRef.current = null;
    }
  }, [messages, isLoadingEarlier, historyError]);

  async function handleLoadEarlier() {
    const el = scrollRef.current;
    if (!el || isLoadingEarlier) return;
    historyAnchorRef.current = {
      height: el.scrollHeight,
      top: el.scrollTop,
      firstId: messages[0]?.id,
    };
    setIsAwayFromBottom(true);
    const loaded = await loadEarlier().catch(() => undefined);
    if (!loaded || loaded.messages[0]?.id === messages[0]?.id) {
      historyAnchorRef.current = null;
    }
  }

  return (
    <div
      className={`relative flex min-h-0 flex-col overflow-hidden ${className}`.trim()}
    >
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-3 font-mono text-sm leading-relaxed"
      >
        {hasEarlier && (
          <div className="mb-3 flex justify-center">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isLoadingEarlier}
              onClick={() => void handleLoadEarlier()}
            >
              {isLoadingEarlier && <Loader2 className="size-3.5 animate-spin" />}
              {t("terminal.loadEarlier")}
            </Button>
          </div>
        )}
        {isLoadingHistory && (
          <p className="py-3 text-center text-xs text-tool-muted">{t("common.loading")}</p>
        )}
        {historyError && (
          <div className="mb-3 flex items-center justify-center gap-2 text-xs text-tool-muted">
            {t("terminal.historyFailed")}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void (hasEarlier ? handleLoadEarlier() : retryHistory())}
            >
              {t("terminal.retryHistory")}
            </Button>
          </div>
        )}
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
        {runView.parts.length === 0 && showComposer && (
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
                variant={isWaitingReply ? "outline" : "destructive"}
                size="sm"
                className="h-7 gap-1.5 font-mono text-xs sm:ml-auto"
                onClick={() => {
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
          <TerminalMessageInput
            key={agentTaskId}
            isActive={isActive}
            onSend={(text) => void sendMessage({ text })}
          />
        </div>
      )}
    </div>
  );
}

function TerminalMessageInput({
  isActive,
  onSend,
}: {
  isActive: boolean;
  onSend: (text: string) => void;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function handleSend() {
    const text = value.trim();
    if (!text) return;
    onSend(text);
    setValue("");
    inputRef.current?.focus();
  }

  return (
    <div className="relative flex items-center gap-2">
      <span className="select-none font-mono text-sm text-terminal-accent">{">"}</span>
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (!isImeComposing(event) && event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            handleSend();
          }
        }}
        placeholder={t(
          isActive ? "terminal.inputPlaceholder" : "terminal.chatAgainPlaceholder",
        )}
        className="flex-1 bg-transparent font-mono text-sm text-tool-foreground outline-none placeholder:text-tool-muted"
      />
      <Button
        variant="ghost"
        size="icon-xs"
        className="text-terminal-accent hover:text-terminal-command"
        onClick={handleSend}
        disabled={!value.trim()}
      >
        <SendHorizonal className="h-4 w-4" />
      </Button>
    </div>
  );
}
