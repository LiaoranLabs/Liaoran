import {
  AlertCircle,
  Brain,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAgentTaskDetail } from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";
import { useAgentLogStore, type AgentStepLog } from "@/stores/agent-logs";
import { useUiStore } from "@/stores/ui";

function statusBadge(status: string | undefined) {
  switch (status) {
    case "running":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-400">
          <Loader2 className="h-3 w-3 animate-spin" />
          {status}
        </span>
      );
    case "completed":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400">
          <CheckCircle2 className="h-3 w-3" />
          {status}
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-red-500/10 px-1.5 py-0.5 text-[10px] text-red-400">
          <XCircle className="h-3 w-3" />
          {status}
        </span>
      );
    case "pending":
      return (
        <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[10px] text-blue-300">
          {status}
        </span>
      );
    default:
      return null;
  }
}

function entryKey(e: AgentStepLog): string {
  return `${e.step}:${e.type}:${e.timestamp}`;
}

function mergeLogs(disk: AgentStepLog[], live: AgentStepLog[]): AgentStepLog[] {
  const seen = new Map<string, AgentStepLog>();
  for (const e of disk) seen.set(`${e.step}:${e.type}`, e);
  for (const e of live) seen.set(`${e.step}:${e.type}`, e);
  return [...seen.values()].sort((a, b) => {
    const t = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
    if (t !== 0) return t;
    return a.step - b.step;
  });
}

export function AgentTerminal() {
  const taskId = useUiStore((s) => s.terminalAgentTaskId);
  const close = useUiStore((s) => s.closeAgentTerminal);

  return (
    <Sheet open={!!taskId} onOpenChange={(open) => !open && close()}>
      <SheetContent
        side="right"
        className="flex w-full flex-col border-l border-border bg-background p-0 sm:max-w-3xl"
        aria-describedby={undefined}
      >
        {taskId ? (
          <TerminalBody agentTaskId={taskId} />
        ) : (
          <SheetHeader className="sr-only">
            <SheetTitle>Agent Terminal</SheetTitle>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  );
}

function TerminalBody({ agentTaskId }: { agentTaskId: string }) {
  const { t } = useI18n();
  const { data: detail } = useAgentTaskDetail(agentTaskId);
  const liveLogs = useAgentLogStore((s) => s.logs[agentTaskId] ?? []);
  const setLogs = useAgentLogStore((s) => s.setLogs);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Seed live store from disk logs once they arrive.
  useEffect(() => {
    if (!detail?.logs) return;
    setLogs(agentTaskId, detail.logs as AgentStepLog[]);
  }, [agentTaskId, detail?.logs, setLogs]);

  const merged = useMemo(
    () => mergeLogs((detail?.logs as AgentStepLog[]) ?? [], liveLogs),
    [detail?.logs, liveLogs],
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [merged.length]);

  return (
    <>
      <SheetHeader className="shrink-0 border-b border-border px-4 py-3 pr-12">
        <SheetTitle className="flex flex-wrap items-center gap-2 font-mono text-sm">
          <Terminal className="h-4 w-4 text-emerald-500" />
          <span>{detail?.agentName ?? t("terminal.title")}</span>
          {statusBadge(detail?.status)}
        </SheetTitle>
      </SheetHeader>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 font-mono text-xs">
        {merged.length === 0 ? (
          <p className="text-muted-foreground">{t("terminal.empty")}</p>
        ) : (
          <div className="space-y-2">
            {merged.map((entry) => (
              <LogEntry key={entryKey(entry)} entry={entry} />
            ))}
          </div>
        )}
        {detail?.error && (
          <div className="mt-3 rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-red-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5" />
              <span className="font-medium">error</span>
            </div>
            <pre className="mt-1 whitespace-pre-wrap break-words">{detail.error}</pre>
          </div>
        )}
      </div>
    </>
  );
}

function LogEntry({ entry }: { entry: AgentStepLog }) {
  const icon = (() => {
    switch (entry.type) {
      case "tool_call":
      case "tool_result":
        return <Wrench className="h-3 w-3 text-blue-400" />;
      case "thinking":
        return <Brain className="h-3 w-3 text-violet-400" />;
      case "text":
        return <MessageSquare className="h-3 w-3 text-foreground/70" />;
      case "error":
        return <AlertCircle className="h-3 w-3 text-red-400" />;
      default:
        return <span className="h-3 w-3" />;
    }
  })();

  return (
    <div className="flex items-start gap-2">
      <span className="mt-0.5 w-8 shrink-0 text-right text-muted-foreground">
        {entry.step}
      </span>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0 flex-1 break-words">
        {entry.toolName && (
          <span className="text-blue-400">{entry.toolName}</span>
        )}
        {entry.toolName && (entry.text || entry.result || entry.args) && " · "}
        {entry.text && <span className="text-foreground/90">{entry.text}</span>}
        {entry.args && (
          <pre className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
            {JSON.stringify(entry.args, null, 2)}
          </pre>
        )}
        {entry.result && (
          <pre className="mt-1 whitespace-pre-wrap break-words text-foreground/80">
            {entry.result}
          </pre>
        )}
      </div>
    </div>
  );
}
