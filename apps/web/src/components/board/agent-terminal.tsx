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
  ChevronRight,
  Loader2,
  Terminal,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

function LogLine({ entry }: { entry: AgentStepLog }) {
  const [expanded, setExpanded] = useState(false);
  const ts = new Date(entry.timestamp).toLocaleTimeString();

  if (entry.type === "tool_call") {
    const argsStr = entry.toolName === "shell"
      ? String(entry.args?.command ?? "")
      : entry.toolName === "git"
        ? `git ${entry.args?.args ?? ""}`
        : entry.toolName === "file_read" || entry.toolName === "file_write"
          ? String(entry.args?.path ?? "")
          : JSON.stringify(entry.args ?? {});
    const isLong = argsStr.length > 100;

    return (
      <div className="group font-mono">
        <div
          className={`flex items-start gap-2 ${isLong ? "cursor-pointer" : ""}`}
          onClick={() => isLong && setExpanded(!expanded)}
        >
          <span className="shrink-0 text-muted-foreground/60">{ts}</span>
          <span className="text-green-400">$</span>
          <span className="text-blue-400">{entry.toolName}</span>
          <span className="text-foreground/80 break-all">{isLong && !expanded ? argsStr.slice(0, 100) + "..." : argsStr}</span>
        </div>
        {isLong && expanded && (
          <pre className="ml-20 mt-1 whitespace-pre-wrap text-foreground/60">{argsStr}</pre>
        )}
      </div>
    );
  }

  if (entry.type === "tool_result") {
    const result = entry.result ?? "";
    const isError = result.startsWith("ERROR:");
    const isLong = result.length > 200;
    const display = isLong && !expanded ? result.slice(0, 200) + "..." : result;

    return (
      <div className="group font-mono">
        <div
          className={`flex items-start gap-2 ${isLong ? "cursor-pointer" : ""}`}
          onClick={() => isLong && setExpanded(!expanded)}
        >
          <span className="shrink-0 text-muted-foreground/60">{ts}</span>
          <span className={isError ? "text-red-400" : "text-muted-foreground/60"}>→</span>
          <pre className={`whitespace-pre-wrap break-all ${isError ? "text-red-400" : "text-foreground/60"}`}>{display}</pre>
        </div>
      </div>
    );
  }

  if (entry.type === "text") {
    return (
      <div className="font-mono flex items-start gap-2">
        <span className="shrink-0 text-muted-foreground/60">{ts}</span>
        <span className="text-yellow-400">AI:</span>
        <span className="text-foreground/90">{entry.text}</span>
      </div>
    );
  }

  if (entry.type === "error") {
    return (
      <div className="font-mono flex items-start gap-2">
        <span className="shrink-0 text-muted-foreground/60">{ts}</span>
        <XCircle className="h-3 w-3 shrink-0 text-red-400 mt-0.5" />
        <span className="text-red-400">{entry.text}</span>
      </div>
    );
  }

  return null;
}

/** Inner content — only mounts when taskId is non-null */
function TerminalContent({ taskId }: { taskId: string }) {
  const liveLogs = useAgentLogStore((s) => s.logs[taskId]);
  const scrollRef = useRef<HTMLDivElement>(null);

  const { data: taskData } = useAgentTaskLogs(taskId);
  const storedLogs = taskData?.logs;
  const status = taskData?.status;

  const logs = (storedLogs && storedLogs.length > 0) ? storedLogs : (liveLogs ?? []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs.length]);

  return (
    <>
      <SheetHeader className="px-6 pt-6 pb-3 border-b border-border">
        <SheetTitle className="flex items-center gap-3">
          <Terminal className="h-5 w-5 text-primary" />
          Agent Terminal
          {status === "running" && (
            <Badge variant="default" className="gap-1">
              <Loader2 className="h-3 w-3 animate-spin" />
              Running
            </Badge>
          )}
          {status === "completed" && (
            <Badge variant="secondary" className="gap-1">
              <CheckCircle2 className="h-3 w-3" />
              Completed
            </Badge>
          )}
          {status === "failed" && (
            <Badge variant="destructive" className="gap-1">
              <XCircle className="h-3 w-3" />
              Failed
            </Badge>
          )}
        </SheetTitle>
      </SheetHeader>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto bg-[#0a0a12] px-4 py-3 text-xs leading-relaxed"
      >
        {logs.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <div className="text-center text-muted-foreground">
              <Terminal className="mx-auto mb-2 h-8 w-8 opacity-30" />
              <p>Waiting for agent output...</p>
              {status === "pending" && <p className="mt-1 text-xs">Task is queued</p>}
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            {logs.map((entry, i) => (
              <LogLine key={i} entry={entry} />
            ))}
            {status === "running" && (
              <div className="flex items-center gap-2 text-muted-foreground font-mono animate-pulse">
                <ChevronRight className="h-3 w-3" />
                <span>_</span>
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
      <SheetContent side="right" className="w-full sm:max-w-2xl p-0 flex flex-col" aria-describedby={undefined}>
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
