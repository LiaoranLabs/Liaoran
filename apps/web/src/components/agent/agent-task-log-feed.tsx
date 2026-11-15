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
import { useAgentTaskDetail, useStopAgentTask } from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";
import { useAgentTaskChat } from "@/hooks/use-agent-task-chat";
import { buildRunView } from "@liaoran/shared/agent/run-view";
import { LivePlan, RunFeed, RunHeader } from "./run-feed";
import { useTerminalScroll } from "./use-terminal-scroll";
import { useCurrentSpace } from "@/hooks/use-spaces";

export function AgentTaskLogFeed({ agentTaskId }: { agentTaskId: string }) {
  const { canWrite } = useCurrentSpace();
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

  const {
    scrollRef,
    contentRef,
    isAwayFromBottom,
    handleScroll,
    scrollToBottom,
    handleLoadEarlier,
  } = useTerminalScroll({
    agentTaskId,
    ready: !isLoadingHistory,
    firstId: messages[0]?.id,
    isLoadingEarlier,
    loadEarlier,
  });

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
  const isActive = status === "running" || status === "pending" || isStreaming;

  const isWaitingReply = agentRunAwaitsComment({
    status: status ?? "",
    kind: detail?.kind ?? "",
  });

  const stopLabel = isWaitingReply ? t("common.cancel") : t("terminal.stop");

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
      }),
    [agentDisplayName, messages, historyContext?.plan, stamp, taskId],
  );
  const hasActivity = runView.turns.some((turn) => turn.parts.length > 0);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto bg-background px-4 py-5 text-sm leading-relaxed [overflow-anchor:none] sm:px-6"
        >
          <div ref={contentRef} className="mx-auto w-full max-w-3xl pb-3">
            {hasEarlier && (
              <div className="mb-3 flex justify-center">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isLoadingEarlier}
                  onClick={() => void handleLoadEarlier()}
                >
                  {isLoadingEarlier && (
                    <Loader2 className="size-3.5 animate-spin" />
                  )}
                  {t("terminal.loadEarlier")}
                </Button>
              </div>
            )}
            {isLoadingHistory && (
              <p className="py-3 text-center text-xs text-tool-muted">
                {t("common.loading")}
              </p>
            )}
            {historyError && (
              <div className="mb-3 flex items-center justify-center gap-2 text-xs text-tool-muted">
                {t("terminal.historyFailed")}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void (hasEarlier ? handleLoadEarlier() : retryHistory())
                  }
                >
                  {t("terminal.retryHistory")}
                </Button>
              </div>
            )}
            {hasActivity && (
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
              turns={runView.turns}
              status={status}
              isStreaming={isStreaming}
              errorText={detail?.error}
            />
            {!hasActivity && (
              <p className="mt-2 text-center text-xs text-tool-muted">
                {t("terminal.inputHint")}
              </p>
            )}
          </div>
        </div>

        {isAwayFromBottom && (
          <div className="pointer-events-none absolute right-4 bottom-4 z-10">
            <Button
              type="button"
              size="sm"
              className="pointer-events-auto h-8 gap-1.5 rounded-full border border-terminal-floating-border bg-terminal-floating px-3 text-xs text-terminal-floating-foreground shadow-lg hover:bg-terminal-floating-hover"
              onClick={scrollToBottom}
            >
              <ArrowDown className="h-3.5 w-3.5" />
              {t("terminal.jumpToLatest")}
            </Button>
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-border bg-card px-4 py-3 sm:px-6">
        <div className="mx-auto w-full max-w-3xl">
          {isActive || isWaitingReply ? (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {status === "running" && (
                <Badge variant="default" className="gap-1 font-mono text-xs">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {t("agentTask.status.running")}
                </Badge>
              )}
              {status === "pending" && (
                <Badge variant="outline" className="gap-1 font-mono text-xs">
                  {t("agentTask.status.pending")}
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
                disabled={stop.isPending || !canWrite}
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
          {canWrite ? (
            <TerminalMessageInput
              key={agentTaskId}
              isActive={isActive}
              onSend={(text) => {
                scrollToBottom();
                void sendMessage({ text });
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("spaces.readOnly")}
            </p>
          )}
        </div>
      </div>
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
  const inputRef = useRef<HTMLTextAreaElement>(null);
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
    <div className="relative flex items-end gap-2 rounded-xl border border-border bg-background p-2 focus-within:ring-1 focus-within:ring-ring">
      <textarea
        rows={1}
        ref={inputRef}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (
            !isImeComposing(event) &&
            event.key === "Enter" &&
            !event.shiftKey
          ) {
            event.preventDefault();
            handleSend();
          }
        }}
        placeholder={t(
          isActive
            ? "terminal.inputPlaceholder"
            : "terminal.chatAgainPlaceholder",
        )}
        aria-label={t("terminal.inputPlaceholder")}
        className="field-sizing-content max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-1 py-2 text-sm leading-5 text-tool-foreground outline-none placeholder:text-tool-muted"
      />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("terminal.send")}
        className="shrink-0 text-terminal-accent hover:text-terminal-command"
        onClick={handleSend}
        disabled={!value.trim()}
      >
        <SendHorizonal className="h-4 w-4" />
      </Button>
    </div>
  );
}
