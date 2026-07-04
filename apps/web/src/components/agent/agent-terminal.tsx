import {
  CheckCircle2,
  Loader2,
  LogOut,
  MessageCircle,
  Terminal,
  XCircle,  ShieldAlert,
} from "lucide-react";
import { agentTaskStatusLabelKey } from "@liaoran/shared";
import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAgentTaskDetail, useEndAgentChat } from "@/hooks/use-agents";
import { useAutoAckTaskOnMount } from "@/hooks/use-agent-review";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";
import { AgentTaskLogFeed } from "./agent-task-log-feed";

// Local fallback so swapping between agent_tasks suspends the terminal
// area only — without it, useAgentChat's get-messages promise bubbles
// up to the route Suspense boundary and the entire page flashes.
function TerminalLoading() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-background text-xs text-tool-muted">
      <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
      Loading activity…
    </div>
  );
}

function statusBadge(status: string | undefined, label: string) {
  switch (status) {
    case "running":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-warning px-1.5 py-0.5 text-xs text-priority-high">
          <Loader2 className="h-3 w-3 animate-spin" />
          {label}
        </span>
      );
    case "discussion":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-discussion px-1.5 py-0.5 text-xs text-discussion-foreground">
          <MessageCircle className="h-3 w-3" />
          {label}
        </span>
      );
    case "awaiting_approval":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-info px-1.5 py-0.5 text-xs text-info-foreground">
          <ShieldAlert className="h-3 w-3" />
          {label}
        </span>
      );
    case "completed":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-success px-1.5 py-0.5 text-xs text-success-foreground">
          <CheckCircle2 className="h-3 w-3" />
          {label}
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-danger px-1.5 py-0.5 text-xs text-priority-urgent">
          <XCircle className="h-3 w-3" />
          {label}
        </span>
      );
    case "stopped":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
          <XCircle className="h-3 w-3" />
          {label}
        </span>
      );
    case "pending":
      return (
        <span className="rounded bg-info px-1.5 py-0.5 text-xs text-info-foreground">
          {label}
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
        className="flex w-full flex-col border-l border-border bg-background p-0 data-[side=right]:w-full data-[side=right]:sm:w-[min(92vw,72rem)] data-[side=right]:sm:max-w-none"
        aria-describedby={undefined}
      >
        {taskId ? (
          // Key on agentTaskId so switching runs hard-resets the
          // selected-file state — opening a fresh terminal shouldn't
          // inherit the previous run's file pin.
          <TerminalBody key={taskId} agentTaskId={taskId} />
        ) : (
          <SheetHeader className="sr-only">
            <SheetTitle>Agent activity</SheetTitle>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  );
}

function TerminalBody({ agentTaskId }: { agentTaskId: string }) {
  const { t } = useI18n();
  const { data: detail } = useAgentTaskDetail(agentTaskId);
  const endChat = useEndAgentChat();
  const close = useUiStore((s) => s.closeAgentTerminal);
  const isOpenChat =
    detail?.kind === "agent-chat" && !detail?.completedAt;

  // Opening the terminal counts as "viewed" — ack the parent task's
  // review state. Server short-circuits when the task isn't actually
  // awaiting review, so re-opens on quiet runs are free.
  useAutoAckTaskOnMount(detail?.taskId);

  function handleEndChat() {
    if (!window.confirm(t("terminal.endChatConfirm"))) return;
    endChat.mutate(agentTaskId, { onSuccess: () => close() });
  }

  // Terminal is transcript-only. The old Workspace tab duplicated
  // the unified /workspace explorer — file chips in the transcript
  // now deep-link there with `?path=`.
  const agentDisplayName = localizeDefaultAgentName(
    detail?.agentName,
    t("brand.agentName"),
  );

  return (
    <>
      <SheetHeader className="shrink-0 flex-row items-center gap-3 border-b border-border bg-card px-4 pt-4 pb-3 pr-14">
        <SheetTitle className="flex min-w-0 flex-1 items-center gap-3 text-foreground">
          <Terminal className="h-4 w-4 shrink-0 text-success-foreground" />
          <span className="truncate font-mono text-sm">
            {agentDisplayName ?? "Agent activity"}
          </span>
          {statusBadge(
            detail?.status,
            (() => {
              const key = detail?.status
                ? agentTaskStatusLabelKey(detail.status)
                : null;
              return key ? t(key) : (detail?.status ?? "");
            })(),
          )}
        </SheetTitle>
        {isOpenChat && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 shrink-0 gap-1 text-xs"
            onClick={handleEndChat}
            disabled={endChat.isPending}
          >
            {endChat.isPending ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <LogOut className="h-3 w-3" />
            )}
            {t("terminal.endChat")}
          </Button>
        )}
      </SheetHeader>

      <div className="flex min-h-0 flex-1 flex-col">
        <Suspense key={agentTaskId} fallback={<TerminalLoading />}>
          <AgentTaskLogFeed
            agentTaskId={agentTaskId}
            showInput
            allowChatAgain
            showJumpToEnd
            defaultToolExpanded={false}
            className="min-h-0 flex-1"
          />
        </Suspense>
      </div>
    </>
  );
}
