import {
  CheckCircle2,
  Loader2,
  Terminal,
  XCircle,
} from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAgentTaskDetail } from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";
import { AgentTaskLogFeed } from "./agent-task-log-feed";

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

export function AgentTerminal() {
  const taskId = useUiStore((s) => s.terminalAgentTaskId);
  const close = useUiStore((s) => s.closeAgentTerminal);

  return (
    <Sheet open={!!taskId} onOpenChange={(open) => !open && close()}>
      <SheetContent
        side="right"
        className="flex w-full flex-col border-l border-zinc-800 bg-[#09090f] p-0 sm:max-w-3xl"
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
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);

  return (
    <>
      <SheetHeader className="shrink-0 border-b border-zinc-800 bg-[#0c0c14] px-4 pt-4 pb-3 pr-14">
        <SheetTitle className="flex min-w-0 flex-wrap items-center gap-3 pr-2 text-zinc-200">
          <Terminal className="h-4 w-4 text-green-500" />
          <span className="font-mono text-sm">
            {detail?.agentName ?? t("terminal.title")}
          </span>
          {statusBadge(detail?.status)}
        </SheetTitle>
      </SheetHeader>

      <AgentTaskLogFeed
        agentTaskId={agentTaskId}
        showInput
        allowChatAgain
        onChatAgain={openAgentTerminal}
        showJumpToEnd
        defaultToolExpanded
        className="min-h-0 flex-1"
      />
    </>
  );
}
