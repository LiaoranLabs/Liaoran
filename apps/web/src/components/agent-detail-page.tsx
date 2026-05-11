import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Loader2,
  LogOut,
  MessageCircle,
  Pencil,
  ScrollText,
  Trash2,
  XCircle,
} from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import {
  AgentTaskFileTree,
  AgentTaskFileViewer,
} from "@/components/agent/agent-task-file-tree";
import { AgentTaskLogFeed } from "@/components/agent/agent-task-log-feed";
import { AgentFormDialog } from "@/components/settings/agent-form-dialog";
import { TaskDetailDialog } from "@/components/task-detail-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  useAgent,
  useAgentTaskDetail,
  useDeleteAgentTask,
  useEndAgentChat,
  useInfiniteAgentTasksByAgent,
  type AgentTaskRow,
} from "@/hooks/use-agents";
import { useAckClarifyReview } from "@/hooks/use-clarify";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

type RunTab = "transcript" | "files";

function StatusIcon({ status }: { status: AgentTaskRow["status"] }) {
  if (status === "running") return <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />;
  if (status === "pending") return <Loader2 className="h-3.5 w-3.5 text-muted-foreground" />;
  if (status === "discussion") return <MessageCircle className="h-3.5 w-3.5 text-sky-400" />;
  if (status === "completed") return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />;
  return <XCircle className="h-3.5 w-3.5 text-destructive" />;
}

function DeleteRunButton({
  agentTaskId,
  onDeleted,
}: {
  agentTaskId: string;
  onDeleted: () => void;
}) {
  const { t } = useI18n();
  const deleteRun = useDeleteAgentTask();

  function handleClick() {
    if (!window.confirm(t("agentDetail.deleteRunConfirm"))) return;
    deleteRun.mutate(agentTaskId, { onSuccess: onDeleted });
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8 shrink-0 gap-1.5 text-xs text-destructive hover:text-destructive"
      onClick={handleClick}
      disabled={deleteRun.isPending}
    >
      {deleteRun.isPending ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Trash2 className="h-3.5 w-3.5" />
      )}
      {t("agentDetail.deleteRun")}
    </Button>
  );
}

function EndChatButton({ agentTaskId }: { agentTaskId: string }) {
  const { t } = useI18n();
  const endChat = useEndAgentChat();

  function handleClick() {
    if (!window.confirm(t("terminal.endChatConfirm"))) return;
    endChat.mutate(agentTaskId);
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8 shrink-0 gap-1.5 text-xs"
      onClick={handleClick}
      disabled={endChat.isPending}
    >
      {endChat.isPending ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <LogOut className="h-3.5 w-3.5" />
      )}
      {t("terminal.endChat")}
    </Button>
  );
}

function RunPanel({ agentTaskId }: { agentTaskId: string }) {
  const { t } = useI18n();
  const { data: detail } = useAgentTaskDetail(agentTaskId);
  const ackReview = useAckClarifyReview();
  const [tab, setTab] = useState<RunTab>("transcript");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  // Mirror AgentTerminal: opening a run on this page acks the parent
  // task's review state. Single-fire per taskId via the ref so a
  // streaming refetch of `detail` doesn't re-ack.
  const ackedRef = useRef<string | null>(null);
  useEffect(() => {
    const taskId = detail?.taskId;
    if (!taskId) return;
    if (ackedRef.current === taskId) return;
    ackedRef.current = taskId;
    ackReview.mutate(taskId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.taskId]);

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2">
        <div
          role="tablist"
          aria-label={t("terminal.title")}
          className="inline-flex rounded-md border border-border bg-background"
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
      </div>

      {/*
        Keep the transcript mounted while the Files tab is open so
        the live stream isn't reset every time the user peeks at the
        file tree. Hidden via class, not unmount.
      */}
      <div
        className={cn(
          "min-h-0 flex-1 flex-col",
          tab === "transcript" ? "flex" : "hidden",
        )}
      >
        <Suspense
          key={agentTaskId}
          fallback={
            <div className="flex min-h-0 flex-1 items-center justify-center bg-background text-xs text-zinc-500">
              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
              Loading transcript…
            </div>
          }
        >
          <AgentTaskLogFeed
            agentTaskId={agentTaskId}
            defaultToolExpanded={false}
            showJumpToEnd
            allowChatAgain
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
    </>
  );
}

function formatTime(value: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AgentDetailPage() {
  const { t } = useI18n();
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const { agentId } = useParams<{ agentId: string }>();
  const { data: agent, isLoading, isError } = useAgent(agentId);
  const historyScrollRef = useRef<HTMLElement | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const {
    data: runPages,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
    isLoading: runsLoading,
  } = useInfiniteAgentTasksByAgent(agentId);
  const runs = useMemo(
    () => runPages?.pages.flatMap((page) => page.rows) ?? [],
    [runPages],
  );
  const totalRuns = runPages?.pages[0]?.total ?? runs.length;
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const selectedRun = selectedRunId
    ? runs.find((r) => r.id === selectedRunId) ?? null
    : null;
  const [editOpen, setEditOpen] = useState(false);

  useEffect(() => {
    setSelectedRunId(null);
  }, [agentId]);

  useEffect(() => {
    if (runs.length === 0) return;
    if (!selectedRunId || !runs.some((r) => r.id === selectedRunId)) {
      setSelectedRunId(runs[0].id);
    }
  }, [runs, selectedRunId]);

  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node || !hasNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      {
        root: historyScrollRef.current,
        rootMargin: "180px 0px",
      },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  if (!agentId) return <Navigate to="/" replace />;
  if (isError) return <Navigate to="/" replace />;

  if (isLoading || !agent) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const config = agent.botConfig;
  const bound = !!config?.provider && !!config?.model;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border px-6 py-4">
        <Link
          to="/"
          className="rounded-md p-1 text-muted-foreground hover:bg-accent/40 hover:text-foreground"
          aria-label={t("agentDetail.back")}
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <Bot className="h-5 w-5 text-primary" />
        <h1 className="text-xl font-semibold">{agent.name}</h1>
        {config?.persona && (
          <Badge variant="secondary" className="text-xs">
            {config.persona}
          </Badge>
        )}
        {bound ? (
          <Badge variant="outline" className="text-xs text-emerald-400">
            {config.provider} · {config.model}
          </Badge>
        ) : (
          <Badge variant="outline" className="text-xs text-amber-400">
            {t("agentDetail.unbound")}
          </Badge>
        )}
        <div className="ml-auto">
          <Button variant="ghost" size="sm" onClick={() => setEditOpen(true)}>
            <Pencil className="h-3.5 w-3.5" />
            {t("common.edit")}
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[380px_minmax(0,1fr)] xl:grid-cols-[420px_minmax(0,1fr)]">
        <aside
          ref={historyScrollRef}
          className="min-h-0 overflow-y-auto border-b border-border bg-card/20 px-5 py-4 lg:border-r lg:border-b-0"
        >
          <section className="flex min-h-0 flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-medium text-muted-foreground">
                {t("agentDetail.recentRuns")}{" "}
                <span className="text-xs text-muted-foreground/70">
                  ({totalRuns})
                </span>
              </h2>
              {isFetching && !isFetchingNextPage && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
              )}
            </div>

            {runsLoading ? (
              <div className="flex items-center justify-center rounded-md border border-dashed border-border px-4 py-8 text-sm text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {t("common.loading")}
              </div>
            ) : runs.length === 0 ? (
              <div className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                {t("agentDetail.noRuns")}
              </div>
            ) : (
              <ul className="flex flex-col gap-1">
                {runs.map((r) => {
                  const active = r.id === selectedRunId;
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedRunId(r.id)}
                        className={`flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left text-sm transition ${
                          active
                            ? "border-primary/40 bg-primary/10 text-foreground"
                            : "border-transparent hover:bg-accent/40"
                        }`}
                      >
                        <StatusIcon status={r.status} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-foreground">
                            {r.summary ??
                              r.error ??
                              r.taskTitle ??
                              r.taskId?.slice(0, 12) ??
                              (r.kind === "agent-chat"
                                ? t("agentDetail.newChat")
                                : r.id.slice(0, 12))}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {formatTime(
                              r.completedAt ?? r.startedAt ?? r.createdAt,
                            )}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <div ref={loadMoreRef} className="flex justify-center py-3">
              {isFetchingNextPage && (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              )}
            </div>
          </section>
        </aside>

        <main className="flex min-h-0 flex-col overflow-hidden px-5 py-4">
          <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-background shadow-sm">
            <div className="flex items-center gap-3 border-b border-border px-4 py-3">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {selectedRun && <StatusIcon status={selectedRun.status} />}
                <h2 className="truncate text-sm font-medium">
                  {selectedRun?.summary ??
                    selectedRun?.error ??
                    selectedRun?.taskTitle ??
                    t("agentDetail.recentRuns")}
                </h2>
              </div>
              {selectedRun && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatTime(
                    selectedRun.completedAt ??
                      selectedRun.startedAt ??
                      selectedRun.createdAt,
                  )}
                </span>
              )}
              {selectedRun?.kind === "agent-chat" &&
                !selectedRun.completedAt && (
                  <EndChatButton agentTaskId={selectedRun.id} />
                )}
              {selectedRun &&
                (selectedRun.status === "completed" ||
                  selectedRun.status === "failed") && (
                  <DeleteRunButton
                    agentTaskId={selectedRun.id}
                    onDeleted={() => setSelectedRunId(null)}
                  />
                )}
              {selectedRun?.taskId && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 shrink-0 gap-1.5 text-xs"
                  onClick={() => openTaskDetail(selectedRun.taskId!)}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {t("agentDetail.openTask")}
                </Button>
              )}
            </div>
            {selectedRunId ? (
              // Key by run id so tab + selected-file state resets
              // cleanly when the user picks a different run.
              <RunPanel key={selectedRunId} agentTaskId={selectedRunId} />
            ) : (
              <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-muted-foreground">
                {t("agentDetail.noRuns")}
              </div>
            )}
          </section>
        </main>
      </div>

      <AgentFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        mode="edit"
        agent={agent}
      />
      <TaskDetailDialog />
    </div>
  );
}
