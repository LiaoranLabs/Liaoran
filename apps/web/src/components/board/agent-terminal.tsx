import { AgentTaskLogFeed } from "@/components/agent/agent-task-log-feed";
import { getAgentTaskStatusLabelKey } from "@/components/board/card-detail-modal.helpers";
import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useAgentTaskLogs } from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";
import { useAgentLogStore } from "@/stores/agent-logs";
import { CheckCircle2, Loader2, Terminal, XCircle } from "lucide-react";

function TerminalContent({ taskId }: { taskId: string }) {
  const { t } = useI18n();
  const { data: taskData } = useAgentTaskLogs(taskId);
  const status = taskData?.status;
  const agentName = (taskData as any)?.agentName ?? null;

  return (
    <>
      <SheetHeader className="shrink-0 border-b border-zinc-800 bg-[#0c0c14] px-4 pt-4 pb-3 pr-14">
        <SheetTitle className="flex min-w-0 flex-wrap items-center gap-3 pr-2 text-zinc-200">
          <Terminal className="h-4 w-4 text-green-500" />
          <span className="font-mono text-sm">{agentName ?? "Agent Terminal"}</span>
          {status === "running" && (
            <Badge variant="default" className="gap-1 font-mono text-[10px]">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t(getAgentTaskStatusLabelKey("running"))}
            </Badge>
          )}
          {status === "completed" && (
            <Badge variant="secondary" className="gap-1 font-mono text-[10px]">
              <CheckCircle2 className="h-3 w-3" />
              {t(getAgentTaskStatusLabelKey("completed"))}
            </Badge>
          )}
          {status === "failed" && (
            <Badge variant="destructive" className="gap-1 font-mono text-[10px]">
              <XCircle className="h-3 w-3" />
              {t(getAgentTaskStatusLabelKey("failed"))}
            </Badge>
          )}
          {status === "pending" && (
            <Badge variant="outline" className="gap-1 font-mono text-[10px]">
              {t(getAgentTaskStatusLabelKey("pending"))}
            </Badge>
          )}
        </SheetTitle>
      </SheetHeader>

      <AgentTaskLogFeed taskId={taskId} showInput showJumpToEnd className="min-h-0 flex-1" defaultToolExpanded />
    </>
  );
}

export function AgentTerminal() {
  const taskId = useAgentLogStore((s) => s.terminalTaskId);
  const closeTerminal = useAgentLogStore((s) => s.closeTerminal);

  return (
    <Sheet open={!!taskId} onOpenChange={(open) => { if (!open) closeTerminal(); }}>
      <SheetContent side="right" className="flex w-full flex-col border-zinc-800 bg-[#09090f] p-0 sm:max-w-4xl" aria-describedby={undefined}>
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
