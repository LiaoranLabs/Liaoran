import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  ExternalLink,
  Loader2,
  LogOut,
  MessageCircle,
  Trash2,
  XCircle,
  ShieldAlert,
} from "lucide-react";
import { agentTaskStatusLabelKey, formatLocalDateTime } from "@liaoran/shared";
import { getAgentDisplayName } from "@liaoran/shared/agent/display-name";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { AgentTaskLogFeed } from "@/components/agent/agent-task-log-feed";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  useAgent,
  useAgentTaskDetail,
  useDeleteAgentTask,
  useEndAgentChat,
  useInfiniteAgentTasksByAgent,
  useStartAgentChat,
  type AgentSummary,
  type AgentTaskRow,
} from "@/hooks/use-agents";
import { useAutoAckTaskOnMount } from "@/hooks/use-agent-review";
import { useI18n } from "@/lib/i18n";
import { showQuotaAwareErrorToast } from "@/lib/billing-errors";
import { useUiStore } from "@/stores/ui";

function StatusIcon({ status }: { status: AgentTaskRow["status"] }) {
  const { t } = useI18n();
  const key = agentTaskStatusLabelKey(status);
  const label = key ? t(key) : status;
  if (status === "running")
    return (
      <Loader2
        className="h-3.5 w-3.5 animate-spin text-primary"
        aria-label={label}
      />
    );
  if (status === "pending")
    return (
      <Loader2
        className="h-3.5 w-3.5 text-muted-foreground"
        aria-label={label}
      />
    );
  if (status === "discussion")
    return (
      <MessageCircle
        className="h-3.5 w-3.5 text-discussion-foreground"
        aria-label={label}
      />
    );
  if (status === "awaiting_approval")
    return (
      <ShieldAlert
        className="h-3.5 w-3.5 text-info-foreground"
        aria-label={label}
      />
    );
  if (status === "completed")
    return (
      <CheckCircle2
        className="h-3.5 w-3.5 text-success-solid"
        aria-label={label}
      />
    );
  if (status === "stopped")
    return (
      <XCircle
        className="h-3.5 w-3.5 text-muted-foreground"
        aria-label={label}
      />
    );
  return (
    <XCircle className="h-3.5 w-3.5 text-destructive" aria-label={label} />
  );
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

function EmptyRunPanel({
  agentId,
  isLoading,
  onStarted,
}: {
  agentId: string;
  isLoading: boolean;
  onStarted: (agentTaskId: string) => void;
}) {
  const { t } = useI18n();
  const startChat = useStartAgentChat();

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center text-sm text-muted-foreground">
      {isLoading ? (
        <Loader2
          className="h-5 w-5 animate-spin"
          aria-label={t("common.loading")}
        />
      ) : (
        <>
          <p>{t("agentDetail.noRuns")}</p>
          <Button
            type="button"
            variant="outline"
            disabled={startChat.isPending}
            onClick={() =>
              startChat.mutate(agentId, {
                onSuccess: ({ agentTaskId }) => onStarted(agentTaskId),
                onError: (error) =>
                  showQuotaAwareErrorToast(t, error, error.message),
              })
            }
          >
            {startChat.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <MessageCircle className="h-4 w-4" />
            )}
            {t("agentDetail.newChat")}
          </Button>
        </>
      )}
    </div>
  );
}

function RunPanel({ agentTaskId }: { agentTaskId: string }) {
  const { data: detail } = useAgentTaskDetail(agentTaskId);

  useAutoAckTaskOnMount(detail?.taskId);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Suspense
        key={agentTaskId}
        fallback={
          <div className="flex min-h-0 flex-1 items-center justify-center bg-background text-xs text-tool-muted">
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
        />
      </Suspense>
    </div>
  );
}

function formatTime(value: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return formatLocalDateTime(d);
}

function RunPanelHeader({
  run,
  onDeleted,
}: {
  run: AgentTaskRow | null;
  onDeleted: () => void;
}) {
  const { t } = useI18n();
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);

  return (
    <div className="flex items-center gap-3 border-b border-border px-4 py-3">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {run && <StatusIcon status={run.status} />}
        <h2 className="truncate text-sm font-medium">
          {run?.summary ??
            run?.error ??
            run?.taskTitle ??
            t("agentDetail.recentRuns")}
        </h2>
      </div>
      {run && (
        <span className="shrink-0 text-xs text-muted-foreground">
          {formatTime(run.completedAt ?? run.startedAt ?? run.createdAt)}
        </span>
      )}
      {run?.kind === "chat" && !run.completedAt && (
        <EndChatButton agentTaskId={run.id} />
      )}
      {run && (run.status === "completed" || run.status === "failed") && (
        <DeleteRunButton agentTaskId={run.id} onDeleted={onDeleted} />
      )}
      {run?.taskId && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 shrink-0 gap-1.5 text-xs"
          onClick={() => openTaskDetail(run.taskId!)}
        >
          <ExternalLink className="h-3.5 w-3.5" />
          {t("agentDetail.openTask")}
        </Button>
      )}
    </div>
  );
}

export function AgentDetailPage() {
  const { t } = useI18n();
  const { agentId } = useParams<{ agentId: string }>();
  const { data: agent, isLoading, isError } = useAgent(agentId);

  if (!agentId || isError) return <Navigate to="/" replace />;
  if (isLoading || !agent) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2
          className="h-5 w-5 animate-spin text-muted-foreground"
          aria-label={t("common.loading")}
        />
      </div>
    );
  }

  return <AgentDetailContent key={agent.id} agent={agent} />;
}

function AgentDetailContent({ agent }: { agent: AgentSummary }) {
  const { t } = useI18n();
  const agentId = agent.id;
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
  const selectedRun =
    runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;
  const resolvedRunId = selectedRun?.id ?? null;
  // Remember the fallback so new runs do not interrupt the current transcript.
  if (selectedRunId !== resolvedRunId) setSelectedRunId(resolvedRunId);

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

  const config = agent.botConfig;
  const bound = !!config?.provider && !!config?.model;
  const agentDisplayName = getAgentDisplayName(agent, t("brand.agentName"));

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
        <h1 className="text-xl font-semibold">{agentDisplayName}</h1>
        {config?.persona && (
          <Badge variant="secondary" className="text-xs">
            {config.persona}
          </Badge>
        )}
        {bound ? (
          <Badge variant="outline" className="text-xs text-success-foreground">
            {config.provider} · {config.model}
          </Badge>
        ) : (
          <Badge variant="outline" className="text-xs text-priority-high">
            {t("agentDetail.unbound")}
          </Badge>
        )}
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
                  const active = r.id === selectedRun?.id;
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
                              (r.kind === "chat"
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
            <RunPanelHeader
              run={selectedRun}
              onDeleted={() => setSelectedRunId(null)}
            />
            {selectedRun ? (
              <RunPanel key={selectedRun.id} agentTaskId={selectedRun.id} />
            ) : (
              <EmptyRunPanel
                agentId={agentId}
                isLoading={runsLoading}
                onStarted={setSelectedRunId}
              />
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
