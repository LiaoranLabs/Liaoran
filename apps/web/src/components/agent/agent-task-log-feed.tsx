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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isExecuteCodeFailureResult } from "@/components/agent/tools/execute-code.helpers";
import {
  formatCommand,
  getResultFormat,
  renderCustomResult,
  shouldFoldByDefault,
} from "@/components/agent/tools";
import {
  useAgentTaskDetail,
  useAgentTaskTranscript,
  useStopAgentTask,
  type AgentTranscriptEntry,
} from "@/hooks/use-agents";
import { useCreateComment } from "@/hooks/use-comments";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
import { useAgentLogStore, type AgentStepLog } from "@/stores/agent-logs";
import {
  buildFeedEntries,
  formatStepTimestamp,
  isNearBottom,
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
    <div className="pl-[4.5rem]">
      <pre
        className={`${
          preserveFormatting
            ? "whitespace-pre overflow-x-auto"
            : "whitespace-pre-wrap break-all"
        } ${
          isError ? "text-red-400" : "text-zinc-400"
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
}: {
  call: AgentStepLog;
  result?: AgentStepLog;
  defaultExpanded: boolean;
}) {
  const customView = renderCustomResult(call, result);
  const resultText = result?.result ?? "";
  const hasExecuteCodeFailure =
    call.toolName === "execute_code" && isExecuteCodeFailureResult(resultText);
  const hasResultOutput = Boolean(resultText && resultText !== "(no output)");
  const [expanded, setExpanded] = useState(
    shouldFoldByDefault(call.toolName)
      ? hasExecuteCodeFailure
      : defaultExpanded || hasExecuteCodeFailure,
  );
  const ts = formatStepTimestamp(call.timestamp);
  const hasDetails = hasResultOutput || !!customView;
  const isError = resultText.startsWith("ERROR:");

  useEffect(() => {
    if (hasExecuteCodeFailure) setExpanded(true);
  }, [hasExecuteCodeFailure]);

  return (
    <div className="mt-2">
      <button
        type="button"
        className={`flex w-full items-start gap-2 text-left ${
          hasDetails ? "cursor-pointer" : "cursor-default"
        }`}
        onClick={() => {
          if (hasDetails) setExpanded((v) => !v);
        }}
      >
        <span className="select-none text-zinc-600">{ts}</span>
        <span className="select-none text-green-500">$</span>
        <span className="text-blue-400">{call.toolName}</span>
        <span className="min-w-0 flex-1 whitespace-pre-wrap break-all text-green-300">
          {formatCommand(call)}
        </span>
        {hasDetails &&
          (expanded ? (
            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
          ) : (
            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
          ))}
      </button>
      {expanded && customView && (
        <div className="mt-2 pl-[4.5rem]">{customView}</div>
      )}
      {expanded && !customView && result && hasResultOutput && (
        <ToolResultBlock
          result={resultText}
          isError={isError}
          toolName={call.toolName}
        />
      )}
      {expanded && !customView && result && !hasResultOutput && (
        <div className="pl-[4.5rem] text-zinc-600">(no output)</div>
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
    <div className="mt-2 flex items-baseline gap-2 border-l-2 border-violet-500/25 pl-3 text-violet-300/80">
      <span className="select-none text-zinc-600">{ts}</span>
      <span className="shrink-0 select-none text-[10px] uppercase tracking-[0.18em] text-violet-400/70">
        thinking
      </span>
      <div className="min-w-0 flex-1">
        {expanded ? (
          <pre className="whitespace-pre-wrap break-words text-violet-300/80">{text}</pre>
        ) : (
          <div className="truncate italic text-violet-300/60">
            {firstLine || "(thinking)"}
          </div>
        )}
        {hasMore && (
          <button
            type="button"
            className="mt-0.5 cursor-pointer text-[11px] uppercase tracking-wider text-violet-400/60 hover:text-violet-300"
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

function UserMessageLine({
  text,
  timestamp,
}: {
  text: string;
  timestamp: string;
}) {
  const ts = formatStepTimestamp(timestamp);
  return (
    <div className="mt-2 flex items-baseline gap-2 border-l-2 border-cyan-500/30 pl-3">
      <span className="select-none text-zinc-600">{ts}</span>
      <span className="font-medium text-cyan-400">you:</span>
      <span className="whitespace-pre-wrap text-cyan-300/90">{text}</span>
    </div>
  );
}

// ── LLM transcript panel ────────────────────────────────────────────────

const TRANSCRIPT_LABEL_KEYS: Record<AgentTranscriptEntry["role"], TranslationKey> = {
  system: "terminal.llmIO.systemPrompt",
  user: "terminal.llmIO.input",
  assistant: "terminal.llmIO.output",
  toolResult: "terminal.llmIO.toolOutput",
  compaction: "terminal.llmIO.compaction",
};

function stringifyTranscriptContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          const r = part as Record<string, unknown>;
          if (typeof r.text === "string") return r.text;
          if (typeof r.thinking === "string") return r.thinking;
          if (r.type === "toolCall") {
            return `[toolCall] ${String(r.name ?? "")} ${JSON.stringify(r.arguments ?? {})}`;
          }
        }
        return JSON.stringify(part);
      })
      .filter(Boolean)
      .join("\n");
  }
  if (content == null) return "";
  return JSON.stringify(content, null, 2);
}

function TranscriptEntryBlock({ entry }: { entry: AgentTranscriptEntry }) {
  const { t } = useI18n();
  const content = stringifyTranscriptContent(entry.message.content);
  const label =
    entry.role === "toolResult" && entry.message.toolName
      ? `${t("terminal.llmIO.toolOutput")}: ${entry.message.toolName}`
      : t(TRANSCRIPT_LABEL_KEYS[entry.role] ?? "terminal.llmIO.input");
  const usage = entry.usage
    ? `input ${entry.usage.input} · output ${entry.usage.output} · cache ${entry.usage.cacheRead} · $${entry.usage.cost.toFixed(4)}`
    : null;
  const tone =
    entry.role === "assistant"
      ? "border-emerald-500/20 bg-emerald-500/[0.03]"
      : entry.role === "toolResult"
        ? "border-blue-500/20 bg-blue-500/[0.03]"
        : entry.role === "compaction"
          ? "border-violet-500/20 bg-violet-500/[0.03]"
          : "border-amber-500/20 bg-amber-500/[0.03]";

  return (
    <div className={`rounded-md border p-3 ${tone}`}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-[0.16em] text-zinc-500">
        <span>{formatStepTimestamp(entry.ts)}</span>
        <span>#{entry.seq}</span>
        <span>{label}</span>
        {usage && (
          <span className="normal-case tracking-normal text-zinc-600">{usage}</span>
        )}
      </div>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-zinc-300">
        {content || t("terminal.llmIO.contentEmpty")}
      </pre>
    </div>
  );
}

function TranscriptPanel({ agentTaskId }: { agentTaskId: string }) {
  const { t } = useI18n();
  const { data, isLoading } = useAgentTaskTranscript(agentTaskId);
  const entries = data?.transcript ?? [];

  if (isLoading) {
    return (
      <div className="rounded-md border border-zinc-800 p-3 text-xs text-zinc-500">
        {t("terminal.llmIO.loading")}
      </div>
    );
  }
  if (entries.length === 0) {
    return (
      <div className="rounded-md border border-zinc-800 p-3 text-xs text-zinc-500">
        {t("terminal.llmIO.empty")}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {entries.map((entry) => (
        <TranscriptEntryBlock key={`${entry.seq}-${entry.ts}`} entry={entry} />
      ))}
    </div>
  );
}

interface AgentTaskLogFeedProps {
  agentTaskId: string;
  showInput?: boolean;
  className?: string;
  defaultToolExpanded?: boolean;
  showJumpToEnd?: boolean;
}

export function AgentTaskLogFeed({
  agentTaskId,
  showInput = false,
  className = "",
  defaultToolExpanded = true,
  showJumpToEnd = false,
}: AgentTaskLogFeedProps) {
  const { t } = useI18n();
  const liveLogs = useAgentLogStore((s) => s.logs[agentTaskId]);
  const setLogs = useAgentLogStore((s) => s.setLogs);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [inputValue, setInputValue] = useState("");
  const [userMessages, setUserMessages] = useState<
    Array<{ text: string; timestamp: string }>
  >([]);
  const [isAwayFromBottom, setIsAwayFromBottom] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);

  const { data: detail } = useAgentTaskDetail(agentTaskId);
  const status = detail?.status;
  const taskId = detail?.taskId ?? null;
  const stop = useStopAgentTask();
  const createComment = useCreateComment();

  // Seed live store from disk logs once they arrive.
  useEffect(() => {
    if (!detail?.logs) return;
    setLogs(agentTaskId, detail.logs as AgentStepLog[]);
  }, [agentTaskId, detail?.logs, setLogs]);

  const live = liveLogs ?? [];
  const stored = (detail?.logs as AgentStepLog[]) ?? [];
  const isActive = status === "running" || status === "pending";
  const canComment = showInput && isActive && !!taskId;

  const feedEntries = useMemo(() => buildFeedEntries(stored, live), [stored, live]);
  const totalCount =
    feedEntries.reduce(
      (acc, e) => acc + (e.type === "tool" ? (e.result ? 2 : 1) : 1),
      0,
    ) + userMessages.length;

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
    if (canComment && inputRef.current) {
      inputRef.current.focus();
    }
  }, [canComment]);

  function handleSend() {
    const text = inputValue.trim();
    if (!text || !taskId) return;
    createComment.mutate({ taskId, text });
    setUserMessages((prev) => [...prev, { text, timestamp: new Date().toISOString() }]);
    setInputValue("");
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <div className={`relative flex min-h-0 flex-col overflow-hidden ${className}`.trim()}>
      <div
        role="tablist"
        aria-label="agent log view"
        className="flex shrink-0 items-center gap-1 border-b border-zinc-800 bg-[#0c0c14] px-2 py-1.5"
      >
        {[
          { key: false, label: t("terminal.tabs.activity") },
          { key: true, label: t("terminal.tabs.llmIO") },
        ].map((tab) => {
          const active = showTranscript === tab.key;
          return (
            <button
              key={String(tab.key)}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setShowTranscript(tab.key)}
              className={`rounded-md px-3 py-1 text-xs font-mono transition-colors ${
                active
                  ? "bg-zinc-800 text-foreground"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto bg-[#09090f] px-4 py-3 font-mono text-[13px] leading-[1.6]"
      >
        {showTranscript ? (
          <TranscriptPanel agentTaskId={agentTaskId} />
        ) : feedEntries.length === 0 && userMessages.length === 0 ? (
          <div className="flex h-full min-h-28 items-center justify-center">
            <div className="text-center">
              <Terminal className="mx-auto mb-3 h-10 w-10 text-zinc-700" />
              <p className="font-mono text-sm text-zinc-500">
                {t("terminal.waiting")}
              </p>
              {status === "pending" && (
                <p className="mt-2 font-mono text-xs text-zinc-600">
                  {t("terminal.queued")}
                </p>
              )}
              {canComment && (
                <p className="mt-2 font-mono text-xs text-zinc-600">
                  {t("terminal.inputHint")}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div>
            {feedEntries.map((entry) =>
              entry.type === "tool" ? (
                <ToolCallBlock
                  key={`tool-${entry.call.step}`}
                  call={entry.call}
                  result={entry.result}
                  defaultExpanded={defaultToolExpanded}
                />
              ) : (
                <TerminalLine key={`line-${entry.entry.step}`} entry={entry.entry} />
              ),
            )}
            {userMessages.map((msg, i) => (
              <UserMessageLine
                key={`msg-${i}`}
                text={msg.text}
                timestamp={msg.timestamp}
              />
            ))}
            {status === "running" && (
              <div className="mt-2 flex items-baseline gap-2">
                <span className="animate-pulse text-green-500">$</span>
                <span className="animate-pulse text-green-500/50">_</span>
              </div>
            )}
            {status === "completed" && (
              <div className="mt-4 border-t border-zinc-800 pt-3 text-xs text-zinc-500">
                {t("terminal.completed")}
              </div>
            )}
            {status === "failed" && (
              <div className="mt-4 border-t border-red-900/30 pt-3 text-xs text-red-400">
                <p className="font-semibold">{t("terminal.failed")}</p>
                {detail?.error && (
                  <pre className="mt-1 whitespace-pre-wrap break-all text-red-400/90">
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
            showInput && isActive ? "bottom-[4.75rem]" : "bottom-4"
          }`}
        >
          <Button
            type="button"
            size="sm"
            className="pointer-events-auto h-8 gap-1.5 rounded-full border border-zinc-700 bg-zinc-950/95 px-3 text-xs text-zinc-100 shadow-lg hover:bg-zinc-900"
            onClick={() => scrollToBottom()}
          >
            <ArrowDown className="h-3.5 w-3.5" />
            {t("terminal.jumpToLatest")}
          </Button>
        </div>
      )}

      {showInput && isActive && (
        <div className="shrink-0 border-t border-zinc-800 bg-[#0c0c14] px-4 py-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {status === "running" && (
              <Badge variant="default" className="gap-1 font-mono text-[10px]">
                <Loader2 className="h-3 w-3 animate-spin" />
                running
              </Badge>
            )}
            {status === "pending" && (
              <Badge variant="outline" className="gap-1 font-mono text-[10px]">
                pending
              </Badge>
            )}
            <Button
              variant="destructive"
              size="sm"
              className="h-7 gap-1.5 font-mono text-xs sm:ml-auto"
              onClick={() => stop.mutate({ agentTaskId, taskId })}
              disabled={stop.isPending}
            >
              <Square className="h-3 w-3" />
              {stop.isPending ? t("terminal.stopping") : t("terminal.stop")}
            </Button>
          </div>
          {canComment && (
            <div className="relative flex items-center gap-2">
              <span className="select-none font-mono text-sm text-cyan-500">{">"}</span>
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={t("terminal.inputPlaceholder")}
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
            </div>
          )}
        </div>
      )}
    </div>
  );
}
