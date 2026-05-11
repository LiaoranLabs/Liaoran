import {
  CheckCircle2,
  FolderOpen,
  Loader2,
  LogOut,
  MessageCircle,
  ScrollText,
  Terminal,
  XCircle,
} from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAgentTaskDetail, useEndAgentChat } from "@/hooks/use-agents";
import { useAckClarifyReview } from "@/hooks/use-clarify";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { AgentTaskLogFeed } from "./agent-task-log-feed";
import {
  AgentTaskFileTree,
  AgentTaskFileViewer,
} from "./agent-task-file-tree";

type TerminalTab = "transcript" | "files";

// Local fallback so swapping between agent_tasks suspends the terminal
// area only — without it, useAgentChat's get-messages promise bubbles
// up to the route Suspense boundary and the entire page flashes.
function TerminalLoading() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-background text-xs text-zinc-500">
      <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
      Loading transcript…
    </div>
  );
}

function statusBadge(status: string | undefined, discussionLabel: string) {
  switch (status) {
    case "running":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-xs text-amber-400">
          <Loader2 className="h-3 w-3 animate-spin" />
          {status}
        </span>
      );
    case "discussion":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-sky-500/10 px-1.5 py-0.5 text-xs text-sky-400">
          <MessageCircle className="h-3 w-3" />
          {discussionLabel}
        </span>
      );
    case "completed":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs text-emerald-400">
          <CheckCircle2 className="h-3 w-3" />
          {status}
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-red-500/10 px-1.5 py-0.5 text-xs text-red-400">
          <XCircle className="h-3 w-3" />
          {status}
        </span>
      );
    case "pending":
      return (
        <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-xs text-blue-300">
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
        className="flex w-full flex-col border-l border-border bg-background p-0 sm:max-w-3xl"
        aria-describedby={undefined}
      >
        {taskId ? (
          // Key on agentTaskId so switching runs hard-resets the
          // selected-file state — opening a fresh terminal shouldn't
          // inherit the previous run's file pin.
          <TerminalBody key={taskId} agentTaskId={taskId} />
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
  const endChat = useEndAgentChat();
  const ackReview = useAckClarifyReview();
  const close = useUiStore((s) => s.closeAgentTerminal);
  const [tab, setTab] = useState<TerminalTab>("transcript");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const isOpenChat =
    detail?.kind === "agent-chat" && !detail?.completedAt;

  // Opening the terminal counts as "viewed" — ack the parent task's
  // review state so the row stops appearing in the To-review queue.
  // ackedRef keeps it single-fire per mount (the task id only flips
  // when the user opens a different run; same-task re-renders skip).
  const ackedRef = useRef<string | null>(null);
  useEffect(() => {
    const taskId = detail?.taskId;
    if (!taskId) return;
    if (ackedRef.current === taskId) return;
    ackedRef.current = taskId;
    ackReview.mutate(taskId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.taskId]);

  function handleEndChat() {
    if (!window.confirm(t("terminal.endChatConfirm"))) return;
    endChat.mutate(agentTaskId, { onSuccess: () => close() });
  }

  return (
    <>
      <SheetHeader className="shrink-0 flex-row items-center gap-3 border-b border-border bg-card px-4 pt-4 pb-3 pr-14">
        <SheetTitle className="flex min-w-0 flex-1 items-center gap-3 text-foreground">
          <Terminal className="h-4 w-4 shrink-0 text-green-500" />
          <span className="truncate font-mono text-sm">
            {detail?.agentName ?? t("terminal.title")}
          </span>
          {statusBadge(detail?.status, t("terminal.discussion"))}
        </SheetTitle>
        <div
          role="tablist"
          aria-label={t("terminal.title")}
          className="inline-flex shrink-0 rounded-md border border-border bg-background"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "transcript"}
            onClick={() => setTab("transcript")}
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 py-1 text-xs",
              tab === "transcript"
                ? "bg-accent/40 text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ScrollText className="h-3.5 w-3.5" />
            {t("terminal.transcript")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "files"}
            onClick={() => setTab("files")}
            className={cn(
              "inline-flex items-center gap-1.5 border-l border-border px-2.5 py-1 text-xs",
              tab === "files"
                ? "bg-accent/40 text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            {t("terminal.files")}
          </button>
        </div>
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
        {/*
          Keep the transcript mounted while the Files tab is open so
          a long-running stream isn't reset every time the user peeks
          at the file tree. The Suspense boundary still keys on
          agentTaskId so swapping runs hard-resets.
        */}
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col",
            tab === "transcript" ? "flex" : "hidden",
          )}
        >
          <Suspense key={agentTaskId} fallback={<TerminalLoading />}>
            <AgentTaskLogFeed
              agentTaskId={agentTaskId}
              showInput
              allowChatAgain
              showJumpToEnd
              defaultToolExpanded
              className="min-h-0 flex-1"
              onOpenScratchWorkspace={(path) => {
                setSelectedPath(path);
                setTab("files");
              }}
            />
          </Suspense>
        </div>
        <div
          className={cn(
            "min-h-0 flex-1 flex-col",
            tab === "files" ? "flex" : "hidden",
          )}
        >
          {selectedPath ? (
            <AgentTaskFileViewer
              agentTaskId={agentTaskId}
              path={selectedPath}
              onClose={() => setSelectedPath(null)}
            />
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto py-2">
              <AgentTaskFileTree
                agentTaskId={agentTaskId}
                selectedPath={selectedPath}
                onSelectFile={setSelectedPath}
                showHeader={false}
              />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
