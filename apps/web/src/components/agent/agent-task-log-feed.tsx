import {
  ArrowDown,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  SendHorizonal,
  Square,
  Terminal,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  formatCommand,
  getResultFormat,
  renderCustomResult,
  shouldFoldByDefault,
} from "@/components/agent/tools";
import { Link } from "react-router";
import {
  useAgentTaskDetail,
  useStopAgentTask,
} from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";
import { useAgentTaskChat } from "@/hooks/use-agent-task-chat";
import {
  buildTimeline,
  extractProducedPath,
  formatStepTimestamp,
  isNearBottom,
  type AgentStepLog,
  type WorkspaceBinding,
} from "./agent-task-log-feed.helpers";

function ToolResultBlock({
  result,
  isError,
  toolName,
}: {
  result: string;
  isError: boolean;
  toolName?: string;
}) {
  const { colorizeLine, preserveFormatting } = getResultFormat(toolName);
  const lines = result.split("\n");

  return (
    <div className="pl-18">
      <pre
        className={`${
          preserveFormatting
            ? "whitespace-pre overflow-x-auto"
            : "whitespace-pre-wrap break-all"
        } ${
          isError ? "text-destructive dark:text-red-400" : "text-foreground dark:text-zinc-400"
        }`}
      >
        {colorizeLine
          ? lines.map((line, i) => <div key={`${i}-${line}`}>{colorizeLine(line)}</div>)
          : result}
      </pre>
    </div>
  );
}

function ToolCallBlock({
  call,
  result,
  defaultExpanded,
  workspaceBinding,
}: {
  call: AgentStepLog;
  result?: AgentStepLog;
  defaultExpanded: boolean;
  workspaceBinding: WorkspaceBinding;
}) {
  const { t } = useI18n();
  const customView = renderCustomResult(call, result);
  const resultText = result?.result ?? "";
  const hasResultOutput = Boolean(resultText && resultText !== "(no output)");
  const [expanded, setExpanded] = useState(
    shouldFoldByDefault(call.toolName) ? false : defaultExpanded,
  );
  const ts = formatStepTimestamp(call.timestamp);
  const hasDetails = hasResultOutput || !!customView;
  const isError = resultText.startsWith("ERROR:");
  const producedPath = isError ? null : extractProducedPath(call);
  const showWorkspaceHint = !!producedPath;

  // Per-tool-call binding, not the run-level one — so a write that
  // followed `set_workspace(null)` mid-turn shows a scratch chip even
  // if the overall run reports a project binding.
  const projectId = workspaceBinding.projectId;
  const projectName = workspaceBinding.projectName ?? projectId;
  const chipLabel = projectId
    ? `${t("terminal.workspaceTabProject")}: ${projectName}`
    : t("terminal.workspaceTab");
  const chipTitle = projectId
    ? `${t("terminal.fileSavedHintProject")} (${projectName})`
    : t("terminal.fileSavedHint");
  const chipClassName =
    "inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 cursor-pointer";

  return (
    <div className="mt-2">
      <div
        role={hasDetails ? "button" : undefined}
        tabIndex={hasDetails ? 0 : undefined}
        className={`flex w-full select-text items-start gap-2 border-l-2 border-transparent pl-3 text-left ${
          hasDetails ? "cursor-pointer" : "cursor-default"
        }`}
        onClick={() => {
          // Don't fire the toggle when the user is just selecting text:
          // a mousedown-drag-mouseup that crosses cells produces a click
          // with a non-collapsed selection. Letting it through would
          // collapse the panel mid-copy.
          if (!hasDetails) return;
          const sel = window.getSelection();
          if (sel && sel.toString().length > 0) return;
          setExpanded((v) => !v);
        }}
        onKeyDown={(e) => {
          if (!hasDetails) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setExpanded((v) => !v);
          }
        }}
      >
        <span className="select-none text-muted-foreground dark:text-zinc-500">{ts}</span>
        <span className="select-none text-muted-foreground dark:text-green-500">$</span>
        <span className="text-primary dark:text-blue-400">{call.toolName}</span>
        <span className="min-w-0 flex-1 whitespace-pre-wrap break-all text-foreground dark:text-green-300">
          {formatCommand(call)}
        </span>
        {showWorkspaceHint && producedPath && (
          // The chip is now always a Link. Project-bound writes deep-
          // link into the project page's file viewer (familiar URL,
          // file lives "with the project"); other writes deep-link
          // into the unified workspace explorer with `?path=` pre-
          // selected. There's no per-task Files tab to bounce into
          // anymore — the global explorer is the only file UI.
          projectId ? (
            <Link
              to={`/projects/${projectId}?file=${encodeURIComponent(producedPath)}`}
              onClick={(e) => e.stopPropagation()}
              className={chipClassName}
              title={chipTitle}
            >
              <FileText className="h-3 w-3" />
              {chipLabel}
            </Link>
          ) : (
            <Link
              to={`/workspace?path=${encodeURIComponent(producedPath)}`}
              onClick={(e) => e.stopPropagation()}
              className={chipClassName}
              title={chipTitle}
            >
              <FileText className="h-3 w-3" />
              {chipLabel}
            </Link>
          )
        )}
        {hasDetails &&
          (expanded ? (
            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground dark:text-zinc-500" />
          ) : (
            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground dark:text-zinc-500" />
          ))}
      </div>
      {expanded && customView && (
        <div className="mt-2 pl-18">{customView}</div>
      )}
      {expanded && !customView && result && hasResultOutput && (
        <ToolResultBlock
          result={resultText}
          isError={isError}
          toolName={call.toolName}
        />
      )}
      {expanded && !customView && result && !hasResultOutput && (
        <div className="pl-18 text-muted-foreground dark:text-zinc-500">(no output)</div>
      )}
    </div>
  );
}

function ThinkingLine({ entry }: { entry: AgentStepLog }) {
  const ts = formatStepTimestamp(entry.timestamp);
  const [expanded, setExpanded] = useState(false);
  const text = entry.text ?? "";
  const firstLine = text.split("\n")[0] ?? "";
  const hasMore = text.includes("\n") || firstLine.length < text.length;

  return (
    <div className="mt-2 flex items-baseline gap-2 border-l-2 border-violet-500/25 pl-3 text-muted-foreground dark:text-violet-300/80">
      <span className="select-none text-muted-foreground dark:text-zinc-500">{ts}</span>
      <span className="shrink-0 select-none text-xs uppercase tracking-widest text-muted-foreground dark:text-violet-400/70">
        thinking
      </span>
      <div className="min-w-0 flex-1">
        {expanded ? (
          <pre className="whitespace-pre-wrap break-words italic text-muted-foreground dark:not-italic dark:text-violet-300/80">{text}</pre>
        ) : (
          <div className="truncate italic text-muted-foreground dark:text-violet-300/60">
            {firstLine || "(thinking)"}
          </div>
        )}
        {hasMore && (
          <button
            type="button"
            className="mt-0.5 cursor-pointer text-xs uppercase tracking-wider text-muted-foreground hover:text-foreground dark:text-violet-400/60 dark:hover:text-violet-300"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "collapse" : "expand"}
          </button>
        )}
      </div>
    </div>
  );
}

function TerminalLine({ entry }: { entry: AgentStepLog }) {
  const ts = formatStepTimestamp(entry.timestamp);

  if (entry.type === "text") {
    return (
      <div className="mt-3 mb-1 flex items-baseline gap-2 border-l-2 border-yellow-500/30 pl-3">
        <span className="select-none text-muted-foreground dark:text-zinc-500">{ts}</span>
        <span className="whitespace-pre-wrap text-foreground dark:text-yellow-300/90">{entry.text}</span>
      </div>
    );
  }

  if (entry.type === "thinking") {
    return <ThinkingLine entry={entry} />;
  }

  if (entry.type === "error") {
    return (
      <div className="mt-2 flex items-baseline gap-2">
        <span className="select-none text-muted-foreground dark:text-zinc-500">{ts}</span>
        <XCircle className="h-3 w-3 shrink-0 translate-y-0.5 text-destructive dark:text-red-500" />
        <span className="whitespace-pre-wrap text-destructive dark:text-red-400">{entry.text}</span>
      </div>
    );
  }

  return null;
}

function ChatMessageLine({
  text,
  timestamp,
  authorName,
  isBot,
}: {
  text: string;
  timestamp: string;
  authorName: string;
  isBot: boolean;
}) {
  const ts = formatStepTimestamp(timestamp);
  return (
    <div
      className={`mt-3 flex items-baseline gap-2 border-l-2 pl-3 ${
        isBot
          ? "border-emerald-500/30"
          : "border-cyan-500/30"
      }`}
    >
      <span className="select-none text-muted-foreground dark:text-zinc-500">{ts}</span>
      <span
        className={`font-medium ${
          isBot
            ? "text-emerald-700 dark:text-emerald-400"
            : "text-primary dark:text-cyan-400"
        }`}
      >
        {isBot ? `${authorName}:` : "you:"}
      </span>
      <span
        className={`whitespace-pre-wrap ${
          isBot
            ? "text-foreground dark:text-emerald-100/90"
            : "text-foreground dark:text-cyan-300/90"
        }`}
      >
        {text}
      </span>
    </div>
  );
}

// The legacy LLM-IO/transcript panel was deleted along with the
// run-driver. Think persists messages in DO sqlite; useAgentChat
// streams them through buildTimeline into the activity feed below.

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
  defaultToolExpanded = true,
  showJumpToEnd = false,
}: AgentTaskLogFeedProps) {
  const { t } = useI18n();
  const { messages, isStreaming, sendMessage, stop: stopChat } =
    useAgentTaskChat(agentTaskId);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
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

  useEffect(() => {
    setInputValue("");
  }, [agentTaskId]);

  // The composer routes through chat.sendMessage in all cases. During
  // an active turn Think queues the new message into the next inference
  // step (messageConcurrency: "queue"); after a turn it triggers a
  // fresh turn on the same DO.
  const canSend = (showInput || allowChatAgain) && !!agentTaskId;
  const showComposer = canSend;
  const composerPending = isStreaming;

  // Single ordered walk over /get-messages output. Every renderable row
  // (user bubble, agent comment bubble, assistant text, tool block)
  // comes from this one pass — no cross-stream merge, no timestamp sort.
  const timelineEntries = useMemo(
    () =>
      buildTimeline(messages, stamp, {
        agentName: detail?.agentName ?? "agent",
        taskId,
        // Seed with the run's currently effective binding. The walk
        // overwrites this the moment it hits a `set_workspace` result,
        // so the seed only matters for tool entries that appear before
        // any set_workspace call in the visible history (typical when
        // no set_workspace has fired — detail.workspaceProjectId
        // matches the task.projectId fallback exactly).
        initialWorkspaceBinding: {
          projectId: detail?.workspaceProjectId ?? null,
          projectName: detail?.workspaceProjectName ?? null,
        },
      }),
    [
      detail?.agentName,
      detail?.workspaceProjectId,
      detail?.workspaceProjectName,
      messages,
      stamp,
      taskId,
    ],
  );
  const totalCount = timelineEntries.length;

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
    if (!isAwayFromBottom) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    setIsAwayFromBottom(!isNearBottom(el));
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
        {timelineEntries.length === 0 ? (
          <div className="flex h-full min-h-28 items-center justify-center">
            <div className="text-center">
              <Terminal className="mx-auto mb-3 h-10 w-10 text-muted-foreground dark:text-zinc-500" />
              <p className="font-mono text-sm text-muted-foreground dark:text-zinc-500">
                {t("terminal.waiting")}
              </p>
              {status === "pending" && (
                <p className="mt-2 font-mono text-xs text-muted-foreground dark:text-zinc-500">
                  {t("terminal.queued")}
                </p>
              )}
              {canSend && (
                <p className="mt-2 font-mono text-xs text-muted-foreground dark:text-zinc-500">
                  {t("terminal.inputHint")}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div>
            {timelineEntries.map((entry) => {
              if (entry.type === "user-bubble") {
                return (
                  <ChatMessageLine
                    key={entry.key}
                    text={entry.text}
                    timestamp={entry.timestamp}
                    authorName="you"
                    isBot={false}
                  />
                );
              }
              if (entry.type === "agent-bubble") {
                return (
                  <ChatMessageLine
                    key={entry.key}
                    text={entry.text}
                    timestamp={entry.timestamp}
                    authorName={entry.authorName}
                    isBot
                  />
                );
              }
              if (entry.type === "tool") {
                return (
                  <ToolCallBlock
                    key={entry.key}
                    call={entry.call}
                    result={entry.result}
                    defaultExpanded={defaultToolExpanded}
                    workspaceBinding={entry.workspaceBinding}
                  />
                );
              }
              return <TerminalLine key={entry.key} entry={entry.entry} />;
            })}
            {status === "running" && (
              <div className="mt-2 flex items-baseline gap-2">
                <span className="animate-pulse text-muted-foreground dark:text-green-500">$</span>
                <span className="animate-pulse text-muted-foreground dark:text-green-500/50">_</span>
              </div>
            )}
            {status === "completed" && (
              <div className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
                {t("terminal.completed")}
              </div>
            )}
            {status === "failed" && (
              <div className="mt-4 border-t border-destructive/30 pt-3 text-xs text-destructive dark:border-red-900/30 dark:text-red-400">
                <p className="font-semibold">{t("terminal.failed")}</p>
                {detail?.error && (
                  <pre className="mt-1 whitespace-pre-wrap break-all text-destructive dark:text-red-400/90">
                    {detail.error}
                  </pre>
                )}
              </div>
            )}
          </div>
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
            className="pointer-events-auto h-8 gap-1.5 rounded-full border border-zinc-700 bg-zinc-900/95 px-3 text-xs text-zinc-100 shadow-lg hover:bg-zinc-800"
            onClick={() => scrollToBottom()}
          >
            <ArrowDown className="h-3.5 w-3.5" />
            {t("terminal.jumpToLatest")}
          </Button>
        </div>
      )}

      {showComposer && (
        <div className="shrink-0 border-t border-border bg-card px-4 py-3">
          {isActive ? (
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
              <Button
                variant="destructive"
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
                {stop.isPending ? t("terminal.stopping") : t("terminal.stop")}
              </Button>
            </div>
          ) : (
            <p className="mb-2 font-mono text-xs text-muted-foreground dark:text-zinc-500">
              {t("terminal.chatAgainHint")}
            </p>
          )}
          <div className="relative flex items-center gap-2">
            <span className="select-none font-mono text-sm text-primary dark:text-cyan-500">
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
              className="flex-1 bg-transparent font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground dark:text-zinc-200 dark:placeholder:text-zinc-600"
              disabled={composerPending}
            />
            <Button
              variant="ghost"
              size="icon-xs"
              className="text-primary hover:text-primary/80 dark:text-cyan-500 dark:hover:text-cyan-400"
              onClick={handleSend}
              disabled={!inputValue.trim() || composerPending}
            >
              <SendHorizonal className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
