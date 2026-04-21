import { buildFeedEntries } from "@/components/agent/agent-task-log-feed.helpers";
import { isExecuteCodeFailureResult } from "@/components/agent/tools/execute-code.helpers";
import { getAgentTaskStatusLabelKey } from "@/components/board/card-detail-modal.helpers";
import { useI18n } from "@/lib/i18n";
import { parseUTC } from "@/lib/utils";
import {
  formatCommand,
  shouldFoldByDefault,
  renderCustomResult,
  getResultFormat,
} from "@/components/agent/tools/index";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  useAgentTaskLogs,
  useAgentTaskTranscript,
  useStopAgentTask,
  type AgentStepLog,
  type AgentTranscriptEntry,
} from "@/hooks/use-agents";
import { useCreateComment } from "@/hooks/use-comments";
import { useAgentLogStore } from "@/stores/agent-logs";
import { useSkillSlashMenu } from "@/components/board/skill-slash-menu";
import {
  ArrowDown,
  ChevronDown,
  ChevronRight,
  Loader2,
  SendHorizonal,
  Square,
  Terminal,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

function ToolResultBlock({
  result,
  isError,
  toolName,
}: {
  result: string;
  isError: boolean;
  toolName?: string;
  defaultExpanded?: boolean;
}) {
  const { colorizeLine, preserveFormatting } = getResultFormat(toolName);
  const lines = result.split("\n");

  return (
    <div className="pl-[4.5rem]">
      <pre className={`${preserveFormatting ? "whitespace-pre overflow-x-auto" : "whitespace-pre-wrap break-all"} ${isError ? "text-red-400" : "text-zinc-400"}`}>
        {colorizeLine
          ? lines.map((line, i) => <div key={i}>{colorizeLine(line)}</div>)
          : lines.join("\n")}
      </pre>
    </div>
  );
}

function formatTimestamp(timestamp: string): string {
  return parseUTC(timestamp).toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}


function ToolCallBlock({
  call,
  result,
  defaultExpanded,
}: {
  call: AgentStepLog;
  result?: AgentStepLog;
  defaultExpanded: boolean;
}) {
  const customView = renderCustomResult(call, result);
  const resultText = result?.result ?? "";
  const hasExecuteCodeFailure = call.toolName === "execute_code" && isExecuteCodeFailureResult(resultText);
  const [expanded, setExpanded] = useState(
    shouldFoldByDefault(call.toolName) ? hasExecuteCodeFailure : defaultExpanded || hasExecuteCodeFailure,
  );
  const ts = formatTimestamp(call.timestamp);
  const hasResultOutput = Boolean(resultText && resultText !== "(no output)");
  const hasDetails = hasResultOutput || !!customView;

  useEffect(() => {
    if (hasExecuteCodeFailure) {
      setExpanded(true);
    }
  }, [hasExecuteCodeFailure]);

  return (
    <div className="mt-2">
      <button
        type="button"
        className={`flex w-full items-start gap-2 text-left ${hasDetails ? "cursor-pointer" : "cursor-default"}`}
        onClick={() => {
          if (hasDetails) setExpanded((value) => !value);
        }}
      >
        <span className="select-none text-zinc-600">{ts}</span>
        <span className="select-none text-green-500">$</span>
        <span className="text-blue-400">{call.toolName}</span>
        <span className="min-w-0 flex-1 whitespace-pre-wrap break-all text-green-300">{formatCommand(call)}</span>
        {hasDetails && (
          expanded
            ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
            : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
        )}
      </button>
      {expanded && customView && (
        <div className="mt-2 pl-[4.5rem]">{customView}</div>
      )}
      {expanded && !customView && result && (
        hasResultOutput ? (
          <ToolResultBlock
            result={resultText}
            isError={resultText.startsWith("ERROR:")}
            toolName={result.toolName}
            defaultExpanded={defaultExpanded}
          />
        ) : (
          <div className="pl-[4.5rem] text-zinc-600">(no output)</div>
        )
      )}
    </div>
  );
}

function ThinkingLine({ entry }: { entry: AgentStepLog }) {
  const ts = formatTimestamp(entry.timestamp);
  const [expanded, setExpanded] = useState(false);
  const text = entry.text ?? "";
  const firstLine = text.split("\n")[0] ?? "";
  const hasMore = text.includes("\n") || firstLine.length < text.length;

  return (
    <div className="mt-2 flex items-baseline gap-2 border-l-2 border-violet-500/25 pl-3 text-violet-300/80">
      <span className="select-none text-zinc-600">{ts}</span>
      <span className="shrink-0 select-none text-[10px] uppercase tracking-[0.18em] text-violet-400/70">
        thinking
      </span>
      <div className="min-w-0 flex-1">
        {expanded ? (
          <pre className="whitespace-pre-wrap break-words text-violet-300/80">{text}</pre>
        ) : (
          <div className="truncate italic text-violet-300/60">{firstLine || "(thinking)"}</div>
        )}
        {hasMore ? (
          <button
            type="button"
            className="mt-0.5 cursor-pointer text-[11px] uppercase tracking-wider text-violet-400/60 hover:text-violet-300"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "collapse" : "expand"}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function TerminalLine({ entry }: { entry: AgentStepLog }) {
  const ts = formatTimestamp(entry.timestamp);

  if (entry.type === "text") {
    return (
      <div className="mt-3 mb-1 flex items-baseline gap-2 border-l-2 border-yellow-500/30 pl-3">
        <span className="select-none text-zinc-600">{ts}</span>
        <span className="whitespace-pre-wrap text-yellow-300/90">{entry.text}</span>
      </div>
    );
  }

  if (entry.type === "thinking") {
    return <ThinkingLine entry={entry} />;
  }

  if (entry.type === "error") {
    return (
      <div className="mt-2 flex items-baseline gap-2">
        <span className="select-none text-zinc-600">{ts}</span>
        <XCircle className="h-3 w-3 shrink-0 translate-y-0.5 text-red-500" />
        <span className="whitespace-pre-wrap text-red-400">{entry.text}</span>
      </div>
    );
  }

  return null;
}

function stringifyContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          const record = part as Record<string, unknown>;
          if (typeof record.text === "string") return record.text;
          if (typeof record.thinking === "string") return record.thinking;
          if (record.type === "toolCall") {
            return `[toolCall] ${String(record.name ?? "")} ${JSON.stringify(record.arguments ?? {})}`;
          }
        }
        return JSON.stringify(part);
      })
      .filter(Boolean)
      .join("\n");
  }
  if (content === undefined || content === null) return "";
  return JSON.stringify(content, null, 2);
}

function transcriptLabel(entry: AgentTranscriptEntry): string {
  if (entry.role === "system") return "System prompt";
  if (entry.role === "user") return "LLM input";
  if (entry.role === "assistant") return "LLM output";
  if (entry.role === "toolResult") return `Tool output${entry.message.toolName ? `: ${entry.message.toolName}` : ""}`;
  return entry.role;
}

function TranscriptEntryBlock({ entry }: { entry: AgentTranscriptEntry }) {
  const content = stringifyContent(entry.message.content);
  const usage = entry.usage
    ? `input ${entry.usage.input} · output ${entry.usage.output} · cache ${entry.usage.cacheRead} · $${entry.usage.cost.toFixed(4)}`
    : null;
  const tone =
    entry.role === "assistant"
      ? "border-emerald-500/20 bg-emerald-500/[0.03]"
      : entry.role === "toolResult"
        ? "border-blue-500/20 bg-blue-500/[0.03]"
        : "border-amber-500/20 bg-amber-500/[0.03]";

  return (
    <div className={`rounded-md border p-3 ${tone}`}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-[0.16em] text-zinc-500">
        <span>{formatTimestamp(entry.ts)}</span>
        <span>#{entry.seq}</span>
        <span>{transcriptLabel(entry)}</span>
        {usage && <span className="normal-case tracking-normal text-zinc-600">{usage}</span>}
      </div>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-zinc-300">
        {content || "(empty)"}
      </pre>
    </div>
  );
}

function TranscriptPanel({ taskId }: { taskId: string }) {
  const { data, isLoading } = useAgentTaskTranscript(taskId);
  const entries = data?.transcript ?? [];

  if (isLoading) {
    return <div className="mt-3 rounded-md border border-zinc-800 p-3 text-xs text-zinc-500">Loading LLM transcript...</div>;
  }

  if (entries.length === 0) {
    return <div className="mt-3 rounded-md border border-zinc-800 p-3 text-xs text-zinc-500">No LLM transcript recorded yet.</div>;
  }

  return (
    <div className="mt-3 space-y-2">
      {entries.map((entry) => (
        <TranscriptEntryBlock key={`${entry.seq}-${entry.ts}`} entry={entry} />
      ))}
    </div>
  );
}

function UserMessageLine({ text, timestamp }: { text: string; timestamp: string }) {
  const ts = parseUTC(timestamp).toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    <div className="mt-2 flex items-baseline gap-2 border-l-2 border-cyan-500/30 pl-3">
      <span className="select-none text-zinc-600">{ts}</span>
      <span className="font-medium text-cyan-400">you:</span>
      <span className="whitespace-pre-wrap text-cyan-300/90">{text}</span>
    </div>
  );
}

function isNearBottom(element: HTMLDivElement, threshold = 50) {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold;
}

export function AgentTaskLogFeed({
  taskId,
  showInput = false,
  className = "",
  defaultToolExpanded = true,
  showJumpToEnd = false,
}: {
  taskId: string;
  showInput?: boolean;
  className?: string;
  defaultToolExpanded?: boolean;
  showJumpToEnd?: boolean;
}) {
  const { t } = useI18n();
  const liveLogs = useAgentLogStore((s) => s.logs[taskId]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [inputValue, setInputValue] = useState("");
  const [userMessages, setUserMessages] = useState<Array<{ text: string; timestamp: string }>>([]);
  const [isAwayFromBottom, setIsAwayFromBottom] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);

  const { data: taskData } = useAgentTaskLogs(taskId);
  const storedLogs = taskData?.logs;
  const status = taskData?.status;
  const cardId = taskData?.cardId;
  const agentId = taskData?.agentId;
  const stopTask = useStopAgentTask();
  const createComment = useCreateComment();

  const { menu: skillSlashMenu, onKeyDown: onSkillSlashKeyDown } = useSkillSlashMenu({
    agentId: agentId ?? null,
    value: inputValue,
    onChange: setInputValue,
    inputRef,
    placement: "above",
  });

  const live = liveLogs ?? [];
  const stored = storedLogs ?? [];
  const isActive = status === "running" || status === "pending";

  const feedEntries = useMemo(() => buildFeedEntries(stored, live), [stored, live]);
  const logs = useMemo(
    () => feedEntries.flatMap((entry) => (entry.type === "tool" ? [entry.call, ...(entry.result ? [entry.result] : [])] : [entry.entry])),
    [feedEntries],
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
    if (!isAwayFromBottom) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    setIsAwayFromBottom(!isNearBottom(el));
  }, [isAwayFromBottom, logs.length, status, userMessages.length]);

  useEffect(() => {
    if (showInput && isActive && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isActive, showInput]);

  const handleSend = () => {
    const text = inputValue.trim();
    if (!text || !cardId) return;

    createComment.mutate({ cardId, text });
    setUserMessages((prev) => [...prev, { text, timestamp: new Date().toISOString() }]);
    setInputValue("");
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    onSkillSlashKeyDown(e);
    if (e.defaultPrevented) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className={`relative flex min-h-0 flex-col overflow-hidden ${className}`.trim()}>
      <div className="flex shrink-0 items-center justify-end border-b border-zinc-800 bg-[#0c0c14] px-4 py-2">
        <Button
          type="button"
          variant={showTranscript ? "secondary" : "ghost"}
          size="xs"
          className="font-mono"
          onClick={() => setShowTranscript((value) => !value)}
        >
          {showTranscript ? "Hide LLM I/O" : "Show LLM I/O"}
        </Button>
      </div>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto bg-[#09090f] px-4 py-3 font-mono text-[13px] leading-[1.6]"
      >
        {showTranscript ? (
          <TranscriptPanel taskId={taskId} />
        ) : logs.length === 0 && userMessages.length === 0 ? (
          <div className="flex h-full min-h-28 items-center justify-center">
            <div className="text-center">
              <Terminal className="mx-auto mb-3 h-10 w-10 text-zinc-700" />
              <p className="font-mono text-sm text-zinc-500">Waiting for agent output...</p>
              {status === "pending" && (
                <p className="mt-2 font-mono text-xs text-zinc-600">Task is queued. Will start shortly.</p>
              )}
              {showInput && isActive && (
                <p className="mt-2 font-mono text-xs text-zinc-600">Type below to send messages to the agent.</p>
              )}
            </div>
          </div>
        ) : (
          <div>
            {feedEntries.map((entry) => (
              entry.type === "tool" ? (
                <ToolCallBlock
                  key={`tool-${entry.call.step}`}
                  call={entry.call}
                  result={entry.result}
                  defaultExpanded={defaultToolExpanded}
                />
              ) : (
                <TerminalLine key={`line-${entry.entry.step}`} entry={entry.entry} />
              )
            ))}
            {userMessages.map((msg, i) => (
              <UserMessageLine key={`msg-${i}`} text={msg.text} timestamp={msg.timestamp} />
            ))}
            {status === "running" && (
              <div className="mt-2 flex items-baseline gap-2">
                <span className="animate-pulse text-green-500">$</span>
                <span className="animate-pulse text-green-500/50">_</span>
              </div>
            )}
            {status === "completed" && (
              <div className="mt-4 border-t border-zinc-800 pt-3 text-xs text-zinc-500">
                Process exited successfully.
              </div>
            )}
            {status === "failed" && (
              <div className="mt-4 border-t border-red-900/30 pt-3 text-xs text-red-400">
                <p className="font-semibold">Process failed.</p>
                {taskData?.error && (
                  <pre className="mt-1 whitespace-pre-wrap break-all text-red-400/90">{taskData.error}</pre>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {showJumpToEnd && isAwayFromBottom && (
        <div className={`pointer-events-none absolute right-4 z-10 ${showInput && isActive ? "bottom-[4.75rem]" : "bottom-4"}`}>
          <Button
            type="button"
            size="sm"
            className="pointer-events-auto h-8 gap-1.5 rounded-full border border-zinc-700 bg-zinc-950/95 px-3 text-xs text-zinc-100 shadow-lg hover:bg-zinc-900"
            onClick={() => scrollToBottom()}
          >
            <ArrowDown className="h-3.5 w-3.5" />
            {t("board.jumpToLatest")}
          </Button>
        </div>
      )}

      {showInput && isActive && (
        <div className="shrink-0 border-t border-zinc-800 bg-[#0c0c14] px-4 py-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {status === "running" && (
              <Badge variant="default" className="gap-1 font-mono text-[10px]">
                <Loader2 className="h-3 w-3 animate-spin" />
                {t(getAgentTaskStatusLabelKey("running"))}
              </Badge>
            )}
            {status === "pending" && (
              <Badge variant="outline" className="gap-1 font-mono text-[10px]">
                {t(getAgentTaskStatusLabelKey("pending"))}
              </Badge>
            )}
            <Button
              variant="destructive"
              size="sm"
              className="h-7 gap-1.5 font-mono text-xs sm:ml-auto"
              onClick={() => stopTask.mutate(taskId)}
              disabled={stopTask.isPending}
            >
              <Square className="h-3 w-3" />
              {stopTask.isPending ? "Stopping..." : "Stop"}
            </Button>
          </div>
          <div className="relative flex items-center gap-2">
            <span className="select-none font-mono text-sm text-cyan-500">{'>'}</span>
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Send a message to the agent..."
              className="flex-1 bg-transparent font-mono text-sm text-zinc-200 outline-none placeholder:text-zinc-600"
              disabled={createComment.isPending}
            />
            <Button
              variant="ghost"
              size="icon-xs"
              className="text-cyan-500 hover:text-cyan-400"
              onClick={handleSend}
              disabled={!inputValue.trim() || createComment.isPending}
            >
              <SendHorizonal className="h-4 w-4" />
            </Button>
            {skillSlashMenu}
          </div>
        </div>
      )}
    </div>
  );
}
