import { parseUTC } from "@/lib/utils";
import { DiffView, FileContentView } from "@/components/agent/diff-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAgentTaskLogs, useStopAgentTask, type AgentStepLog } from "@/hooks/use-agents";
import { useCreateComment } from "@/hooks/use-comments";
import { useAgentLogStore } from "@/stores/agent-logs";
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  SendHorizonal,
  Square,
  Terminal,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const COLLAPSE_LINE_THRESHOLD = 25;

function formatCommand(entry: AgentStepLog): string {
  const args = entry.args ?? {};
  const parts: string[] = [];

  for (const [key, value] of Object.entries(args)) {
    const str = typeof value === "string" ? value : JSON.stringify(value);
    if (str.length > 200) {
      parts.push(`${key}="${str.slice(0, 80)}..." (${str.length} chars)`);
    } else if (str.includes(" ") || str.includes("\n")) {
      parts.push(`${key}="${str}"`);
    } else {
      parts.push(str);
    }
  }

  return parts.length > 0 ? parts.join(" ") : "(no args)";
}

function colorizeKanbanOutput(line: string): React.ReactNode {
  if (/^[─═]{2,}/.test(line)) {
    return <span className="font-semibold text-purple-400">{line}</span>;
  }
  if (line.startsWith("✔")) {
    return <span className="text-green-400">{line}</span>;
  }
  if (line.includes("✖")) {
    return <span className="text-red-400">{line}</span>;
  }
  if (/^\s+[○◎▶✖✔]/.test(line)) {
    const match = line.match(/^(\s+)([○◎▶✖✔])\s(.+)$/);
    if (match) {
      const iconColor: Record<string, string> = {
        "○": "text-zinc-500",
        "◎": "text-cyan-400",
        "▶": "text-yellow-400",
        "✖": "text-red-400",
        "✔": "text-green-400",
      };
      return (
        <span>
          <span>{match[1]}</span>
          <span className={iconColor[match[2]] ?? "text-zinc-400"}>{match[2]}</span>
          <span className="text-zinc-200"> {match[3]}</span>
        </span>
      );
    }
  }
  if (/^\s+(id|status|assignee|assigned|labels|Boards|Members|Agents):/.test(line)) {
    const match = line.match(/^(\s+)([\w]+):\s*(.*)$/);
    if (match) {
      return (
        <span>
          <span>{match[1]}</span>
          <span className="text-zinc-500">{match[2]}:</span>
          <span className="text-zinc-400"> {match[3]}</span>
        </span>
      );
    }
  }
  if (/^\s+[←→]/.test(line)) {
    return <span className="text-orange-400/80">{line}</span>;
  }
  if (/^\s+•/.test(line)) {
    return <span className="text-zinc-400">{line}</span>;
  }
  return <span>{line}</span>;
}

function isKanbanOutput(result: string, toolName?: string): boolean {
  if (toolName && /^(board_view|project_view|card_create|card_update|card_comment|list_create|list_update)$/.test(toolName)) {
    return true;
  }
  return /^[─═]{2,}|^\s+[○◎▶✖✔]/.test(result);
}

function ToolResultBlock({
  result,
  isError,
  toolName,
  defaultExpanded,
}: {
  result: string;
  isError: boolean;
  toolName?: string;
  defaultExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const lines = result.split("\n");
  const isLong = lines.length > COLLAPSE_LINE_THRESHOLD;
  const kanban = isKanbanOutput(result, toolName);

  const visibleLines = isLong && !expanded ? lines.slice(0, COLLAPSE_LINE_THRESHOLD) : lines;
  const hiddenCount = lines.length - COLLAPSE_LINE_THRESHOLD;

  return (
    <div className="pl-[4.5rem]">
      <pre className={`whitespace-pre-wrap break-all ${isError ? "text-red-400" : "text-zinc-400"}`}>
        {kanban
          ? visibleLines.map((line, i) => <div key={i}>{colorizeKanbanOutput(line)}</div>)
          : visibleLines.join("\n")}
      </pre>
      {isLong && !expanded && (
        <button
          onClick={() => setExpanded(true)}
          className="mt-1 text-xs text-zinc-500 transition-colors hover:text-zinc-300"
        >
          … +{hiddenCount} lines (click to expand)
        </button>
      )}
      {isLong && expanded && (
        <button
          onClick={() => setExpanded(false)}
          className="mt-1 text-xs text-zinc-500 transition-colors hover:text-zinc-300"
        >
          (collapse)
        </button>
      )}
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

function renderToolPreview(entry: AgentStepLog) {
  const filePath = entry.args?.path;

  if (entry.toolName === "file_edit") {
    const oldText = entry.args?.old_string;
    const newText = entry.args?.new_string;
    if (typeof filePath === "string" && typeof oldText === "string" && typeof newText === "string") {
      return <DiffView filePath={filePath} oldText={oldText} newText={newText} />;
    }
  }

  if (entry.toolName === "file_write" && typeof filePath === "string" && typeof entry.args?.content === "string") {
    return <FileContentView filePath={filePath} content={entry.args.content} />;
  }

  return null;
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
  const [expanded, setExpanded] = useState(defaultExpanded);
  const ts = formatTimestamp(call.timestamp);
  const preview = renderToolPreview(call);
  const resultText = result?.result ?? "";
  const hasResultOutput = Boolean(resultText && resultText !== "(no output)");
  const hasDetails = Boolean(preview) || hasResultOutput;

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
      {expanded && preview && <div className="mt-2 pl-[4.5rem]">{preview}</div>}
      {expanded && result && (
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

type FeedEntry =
  | { type: "tool"; call: AgentStepLog; result?: AgentStepLog }
  | { type: "log"; entry: AgentStepLog };

function groupToolLogs(logs: AgentStepLog[]): FeedEntry[] {
  const result: FeedEntry[] = [];
  const pendingCalls: AgentStepLog[] = [];

  for (const entry of logs) {
    if (entry.type === "tool_call") {
      pendingCalls.push(entry);
    } else if (entry.type === "tool_result" && pendingCalls.length > 0) {
      const matchIdx = pendingCalls.findIndex((c) => c.toolName === entry.toolName);
      if (matchIdx >= 0) {
        result.push({ type: "tool", call: pendingCalls[matchIdx], result: entry });
        pendingCalls.splice(matchIdx, 1);
      } else {
        result.push({ type: "tool", call: pendingCalls.shift()!, result: entry });
      }
    } else {
      result.push(...pendingCalls.splice(0).map((call) => ({ type: "tool", call }) as FeedEntry));
      result.push({ type: "log", entry });
    }
  }

  result.push(...pendingCalls.map((call) => ({ type: "tool", call }) as FeedEntry));
  return result;
}

export function AgentTaskLogFeed({
  taskId,
  showInput = false,
  className = "",
  defaultToolExpanded = true,
}: {
  taskId: string;
  showInput?: boolean;
  className?: string;
  defaultToolExpanded?: boolean;
}) {
  const liveLogs = useAgentLogStore((s) => s.logs[taskId]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const userScrolledUp = useRef(false);
  const [inputValue, setInputValue] = useState("");
  const [userMessages, setUserMessages] = useState<Array<{ text: string; timestamp: string }>>([]);

  const { data: taskData } = useAgentTaskLogs(taskId);
  const storedLogs = taskData?.logs;
  const status = taskData?.status;
  const cardId = taskData?.cardId;
  const stopTask = useStopAgentTask();
  const createComment = useCreateComment();

  const live = liveLogs ?? [];
  const stored = storedLogs ?? [];
  const logs = stored.length >= live.length ? stored : live;
  const isActive = status === "running" || status === "pending";

  const feedEntries = useMemo(() => groupToolLogs(logs), [logs]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    userScrolledUp.current = distanceFromBottom > 50;
  }, []);

  useEffect(() => {
    if (!userScrolledUp.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs.length, userMessages.length]);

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

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`overflow-y-auto bg-[#09090f] px-4 py-3 font-mono text-[13px] leading-[1.6] ${className}`.trim()}
      >
        {logs.length === 0 && userMessages.length === 0 ? (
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

      {showInput && isActive && (
        <div className="shrink-0 border-t border-zinc-800 bg-[#0c0c14] px-4 py-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {status === "running" && (
              <Badge variant="default" className="gap-1 font-mono text-[10px]">
                <Loader2 className="h-3 w-3 animate-spin" />
                RUNNING
              </Badge>
            )}
            {status === "pending" && (
              <Badge variant="outline" className="gap-1 font-mono text-[10px]">
                QUEUED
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
          <div className="flex items-center gap-2">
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
          </div>
        </div>
      )}
    </>
  );
}
