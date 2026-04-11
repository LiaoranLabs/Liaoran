import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useAgentTaskLogs, useStopAgentTask, type AgentStepLog } from "@/hooks/use-agents";
import { useCreateComment } from "@/hooks/use-comments";
import { useAgentLogStore } from "@/stores/agent-logs";
import {
  CheckCircle2,
  Loader2,
  SendHorizonal,
  Square,
  Terminal,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Format a tool call for terminal display — generic, no hardcoded tool names.
 * Shows: toolName key=value key=value (long values truncated)
 */
function formatCommand(entry: AgentStepLog): string {
  const args = entry.args ?? {};
  const parts: string[] = [];

  for (const [key, value] of Object.entries(args)) {
    const str = typeof value === "string" ? value : JSON.stringify(value);
    // Truncate long values (file content, etc.) but show short args in full
    if (str.length > 200) {
      parts.push(`${key}="${str.slice(0, 80)}..." (${str.length} chars)`);
    } else if (str.includes(" ") || str.includes("\n")) {
      parts.push(`${key}="${str}"`);
    } else {
      parts.push(str); // Short single arg — show just the value for clean display
    }
  }

  return parts.length > 0 ? parts.join(" ") : "(no args)";
}

const COLLAPSE_LINE_THRESHOLD = 25;

/** Colorize kanban tool output — status icons, IDs, headers */
function colorizeKanbanOutput(line: string): React.ReactNode {
  // Board/project section headers: ── List Name (3) ── or ═══ Project ═══
  if (/^[─═]{2,}/.test(line)) {
    return <span className="text-purple-400 font-semibold">{line}</span>;
  }
  // Success lines: ✔ Card created: ...
  if (line.startsWith("✔")) {
    return <span className="text-green-400">{line}</span>;
  }
  // Blocked lines: ✖ blocked: ...
  if (line.includes("✖")) {
    return <span className="text-red-400">{line}</span>;
  }
  // Status icons at card start
  if (/^\s+[○◎▶✖✔]/.test(line)) {
    const match = line.match(/^(\s+)([○◎▶✖✔])\s(.+)$/);
    if (match) {
      const iconColor: Record<string, string> = {
        "○": "text-zinc-500", "◎": "text-cyan-400", "▶": "text-yellow-400",
        "✖": "text-red-400", "✔": "text-green-400",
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
  // Metadata lines (id:, status:, assigned:, etc.)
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
  // Dependency lines: ← blocked by / → blocks
  if (/^\s+[←→]/.test(line)) {
    return <span className="text-orange-400/80">{line}</span>;
  }
  // Bullet points
  if (/^\s+•/.test(line)) {
    return <span className="text-zinc-400">{line}</span>;
  }
  return <span>{line}</span>;
}

/** Detect if output is from kanban tools */
function isKanbanOutput(result: string, toolName?: string): boolean {
  if (toolName && /^(board_view|project_view|card_create|card_update|card_comment|list_create|list_update)$/.test(toolName)) return true;
  return /^[─═]{2,}|^\s+[○◎▶✖✔]/.test(result);
}

/** Tool result with smart rendering — collapsible, colorized for kanban */
function ToolResultBlock({ result, isError, toolName }: { result: string; isError: boolean; toolName?: string }) {
  const [expanded, setExpanded] = useState(false);
  const lines = result.split("\n");
  const isLong = lines.length > COLLAPSE_LINE_THRESHOLD;
  const kanban = isKanbanOutput(result, toolName);

  const visibleLines = isLong && !expanded ? lines.slice(0, COLLAPSE_LINE_THRESHOLD) : lines;
  const hiddenCount = lines.length - COLLAPSE_LINE_THRESHOLD;

  return (
    <div className="pl-[4.5rem]">
      <pre className={`whitespace-pre-wrap break-all ${isError ? "text-red-400" : "text-zinc-400"}`}>
        {kanban
          ? visibleLines.map((line, i) => (
              <div key={i}>{colorizeKanbanOutput(line)}</div>
            ))
          : visibleLines.join("\n")
        }
      </pre>
      {isLong && !expanded && (
        <button
          onClick={() => setExpanded(true)}
          className="mt-1 text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
        >
          … +{hiddenCount} lines (click to expand)
        </button>
      )}
      {isLong && expanded && (
        <button
          onClick={() => setExpanded(false)}
          className="mt-1 text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
        >
          (collapse)
        </button>
      )}
    </div>
  );
}

/** Single log entry rendered as a terminal line */
function TerminalLine({ entry }: { entry: AgentStepLog }) {
  const ts = new Date(entry.timestamp).toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  if (entry.type === "tool_call") {
    return (
      <div className="mt-2">
        <div className="flex items-baseline gap-2">
          <span className="select-none text-zinc-600">{ts}</span>
          <span className="select-none text-green-500">$</span>
          <span className="text-blue-400">{entry.toolName}</span>
          <span className="text-green-300">{formatCommand(entry)}</span>
        </div>
      </div>
    );
  }

  if (entry.type === "tool_result") {
    const result = entry.result ?? "";
    const isError = result.startsWith("ERROR:");
    if (!result || result === "(no output)") {
      return (
        <div className="text-zinc-600 pl-[4.5rem]">(no output)</div>
      );
    }
    return <ToolResultBlock result={result} isError={isError} toolName={entry.toolName} />;
  }

  if (entry.type === "text") {
    return (
      <div className="mt-3 mb-1 flex items-baseline gap-2 border-l-2 border-yellow-500/30 pl-3">
        <span className="select-none text-zinc-600">{ts}</span>
        <span className="text-yellow-300/90 whitespace-pre-wrap">{entry.text}</span>
      </div>
    );
  }

  if (entry.type === "error") {
    return (
      <div className="mt-2 flex items-baseline gap-2">
        <span className="select-none text-zinc-600">{ts}</span>
        <XCircle className="h-3 w-3 shrink-0 text-red-500 translate-y-0.5" />
        <span className="text-red-400 whitespace-pre-wrap">{entry.text}</span>
      </div>
    );
  }

  return null;
}

/** User message displayed in the terminal */
function UserMessageLine({ text, timestamp }: { text: string; timestamp: string }) {
  const ts = new Date(timestamp).toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    <div className="mt-2 flex items-baseline gap-2 border-l-2 border-cyan-500/30 pl-3">
      <span className="select-none text-zinc-600">{ts}</span>
      <span className="text-cyan-400 font-medium">you:</span>
      <span className="text-cyan-300/90 whitespace-pre-wrap">{text}</span>
    </div>
  );
}

/**
 * Reorder logs so each tool_call is immediately followed by its tool_result.
 * When tools run in parallel, the raw order is [call A, call B, result A, result B].
 * This groups them as [call A, result A, call B, result B].
 */
function groupToolLogs(logs: AgentStepLog[]): AgentStepLog[] {
  const result: AgentStepLog[] = [];
  const pendingCalls: AgentStepLog[] = [];

  for (const entry of logs) {
    if (entry.type === "tool_call") {
      pendingCalls.push(entry);
    } else if (entry.type === "tool_result" && pendingCalls.length > 0) {
      // Find the matching call by toolName
      const matchIdx = pendingCalls.findIndex((c) => c.toolName === entry.toolName);
      if (matchIdx >= 0) {
        result.push(pendingCalls[matchIdx], entry);
        pendingCalls.splice(matchIdx, 1);
      } else {
        // No matching call found — flush oldest pending call, then add result
        result.push(pendingCalls.shift()!, entry);
      }
    } else {
      // Flush any remaining pending calls before non-tool entries
      result.push(...pendingCalls.splice(0), entry);
    }
  }

  // Flush any remaining pending calls (tools still running)
  result.push(...pendingCalls);

  return result;
}

/** Inner content — only mounts when taskId is non-null */
function TerminalContent({ taskId }: { taskId: string }) {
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

  // Merge logs: use whichever source has more entries (live logs accumulate during run,
  // stored logs appear after completion). This prevents the list from shrinking on re-render.
  const live = liveLogs ?? [];
  const stored = storedLogs ?? [];
  const logs = stored.length >= live.length ? stored : live;
  const isActive = status === "running" || status === "pending";

  // Smart auto-scroll: scroll to bottom unless user scrolled up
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

  // Focus input when terminal opens and agent is running
  useEffect(() => {
    if (isActive && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isActive]);

  const handleSend = () => {
    const text = inputValue.trim();
    if (!text || !cardId) return;

    // Post as card comment so the agent sees it via tool result injection
    createComment.mutate({ cardId, text });

    // Show in terminal immediately
    setUserMessages((prev) => [...prev, { text, timestamp: new Date().toISOString() }]);
    setInputValue("");

    // Re-focus input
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
      <SheetHeader className="shrink-0 border-b border-zinc-800 bg-[#0c0c14] px-4 pt-4 pb-3 pr-14">
        <SheetTitle className="flex min-w-0 flex-wrap items-center gap-3 pr-2 text-zinc-200">
          <Terminal className="h-4 w-4 text-green-500" />
          <span className="font-mono text-sm">Agent Terminal</span>
          {status === "running" && (
            <Badge variant="default" className="gap-1 font-mono text-[10px]">
              <Loader2 className="h-3 w-3 animate-spin" />
              RUNNING
            </Badge>
          )}
          {status === "completed" && (
            <Badge variant="secondary" className="gap-1 font-mono text-[10px]">
              <CheckCircle2 className="h-3 w-3" />
              DONE
            </Badge>
          )}
          {status === "failed" && (
            <Badge variant="destructive" className="gap-1 font-mono text-[10px]">
              <XCircle className="h-3 w-3" />
              FAILED
            </Badge>
          )}
          {status === "pending" && (
            <Badge variant="outline" className="gap-1 font-mono text-[10px]">
              QUEUED
            </Badge>
          )}
          {isActive && (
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
          )}
        </SheetTitle>
      </SheetHeader>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto bg-[#09090f] px-4 py-3 font-mono text-[13px] leading-[1.6]"
      >
        {logs.length === 0 && userMessages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <div className="text-center">
              <Terminal className="mx-auto mb-3 h-10 w-10 text-zinc-700" />
              <p className="text-zinc-500 font-mono text-sm">Waiting for agent output...</p>
              {status === "pending" && (
                <p className="mt-2 text-zinc-600 font-mono text-xs">Task is queued. Will start shortly.</p>
              )}
              {isActive && (
                <p className="mt-2 text-zinc-600 font-mono text-xs">Type below to send messages to the agent.</p>
              )}
            </div>
          </div>
        ) : (
          <div>
            {groupToolLogs(logs).map((entry, i) => (
              <TerminalLine key={`log-${i}`} entry={entry} />
            ))}
            {userMessages.map((msg, i) => (
              <UserMessageLine key={`msg-${i}`} text={msg.text} timestamp={msg.timestamp} />
            ))}
            {status === "running" && (
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-green-500 animate-pulse">$</span>
                <span className="animate-pulse text-green-500/50">_</span>
              </div>
            )}
            {status === "completed" && (
              <div className="mt-4 border-t border-zinc-800 pt-3 text-zinc-500 text-xs">
                Process exited successfully.
              </div>
            )}
            {status === "failed" && (
              <div className="mt-4 border-t border-red-900/30 pt-3 text-red-400 text-xs">
                <p className="font-semibold">Process failed.</p>
                {taskData?.error && (
                  <pre className="mt-1 whitespace-pre-wrap break-all text-red-400/90">{taskData.error}</pre>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Input bar — visible when agent is running */}
      {isActive && (
        <div className="shrink-0 border-t border-zinc-800 bg-[#0c0c14] px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-cyan-500 font-mono text-sm select-none">{'>'}</span>
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Send a message to the agent..."
              className="flex-1 bg-transparent text-zinc-200 font-mono text-sm placeholder:text-zinc-600 outline-none"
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

export function AgentTerminal() {
  const taskId = useAgentLogStore((s) => s.terminalTaskId);
  const closeTerminal = useAgentLogStore((s) => s.closeTerminal);

  return (
    <Sheet open={!!taskId} onOpenChange={(open) => { if (!open) closeTerminal(); }}>
      <SheetContent side="right" className="w-full sm:max-w-4xl p-0 flex flex-col bg-[#09090f] border-zinc-800" aria-describedby={undefined}>
        {taskId ? (
          <TerminalContent taskId={taskId} />
        ) : (
          <SheetHeader className="sr-only">
            <SheetTitle>Agent Terminal</SheetTitle>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  );
}
