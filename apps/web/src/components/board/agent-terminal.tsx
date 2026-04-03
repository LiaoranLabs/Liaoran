import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useAgentTaskLogs, type AgentStepLog } from "@/hooks/use-agents";
import { useAgentLogStore } from "@/stores/agent-logs";
import {
  CheckCircle2,
  Loader2,
  Terminal,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useRef } from "react";

/**
 * Format a command for display based on tool type.
 */
function formatCommand(entry: AgentStepLog): string {
  switch (entry.toolName) {
    case "shell":
      return String(entry.args?.command ?? "");
    case "git":
      return `git ${entry.args?.args ?? ""}`;
    case "file_read":
      return `cat ${entry.args?.path ?? ""}`;
    case "file_write": {
      const len = String(entry.args?.content ?? "").length;
      return `write ${entry.args?.path ?? ""} (${len} chars)`;
    }
    case "card_comment":
      return `comment "${String(entry.args?.text ?? "").slice(0, 60)}"`;
    case "card_update":
      return `card-update ${JSON.stringify(entry.args ?? {})}`;
    case "card_create":
      return `card-create "${entry.args?.name}" → ${entry.args?.listId}`;
    case "card_list":
      return entry.args?.listId ? `card-list ${entry.args.listId}` : "card-list --all";
    default:
      return `${entry.toolName} ${JSON.stringify(entry.args ?? {})}`;
  }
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
    return (
      <pre className={`whitespace-pre-wrap break-all pl-[4.5rem] ${isError ? "text-red-400" : "text-zinc-400"}`}>
        {result}
      </pre>
    );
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

/** Inner content — only mounts when taskId is non-null */
function TerminalContent({ taskId }: { taskId: string }) {
  const liveLogs = useAgentLogStore((s) => s.logs[taskId]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const userScrolledUp = useRef(false);

  const { data: taskData } = useAgentTaskLogs(taskId);
  const storedLogs = taskData?.logs;
  const status = taskData?.status;

  const logs = (storedLogs && storedLogs.length > 0) ? storedLogs : (liveLogs ?? []);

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
  }, [logs.length]);

  return (
    <>
      <SheetHeader className="shrink-0 px-4 pt-4 pb-3 border-b border-zinc-800 bg-[#0c0c14]">
        <SheetTitle className="flex items-center gap-3 text-zinc-200">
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
        </SheetTitle>
      </SheetHeader>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto bg-[#09090f] px-4 py-3 font-mono text-[13px] leading-[1.6]"
      >
        {logs.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <div className="text-center">
              <Terminal className="mx-auto mb-3 h-10 w-10 text-zinc-700" />
              <p className="text-zinc-500 font-mono text-sm">Waiting for agent output...</p>
              {status === "pending" && (
                <p className="mt-2 text-zinc-600 font-mono text-xs">Task is queued. Will start shortly.</p>
              )}
            </div>
          </div>
        ) : (
          <div>
            {logs.map((entry, i) => (
              <TerminalLine key={i} entry={entry} />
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
                Process failed. See error above.
              </div>
            )}
          </div>
        )}
      </div>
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
