import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Loader2,
  Pencil,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { AgentMemoryPanel } from "@/components/agent/agent-memory-panel";
import { AgentSkillsPanel } from "@/components/agent/agent-skills-panel";
import { AgentTaskLogFeed } from "@/components/agent/agent-task-log-feed";
import { AgentFormDialog } from "@/components/settings/agent-form-dialog";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  useAgent,
  useAgentTasksByAgent,
  useDeleteAgent,
  type AgentTaskRow,
} from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";

function StatusIcon({ status }: { status: AgentTaskRow["status"] }) {
  if (status === "running") return <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />;
  if (status === "pending") return <Loader2 className="h-3.5 w-3.5 text-muted-foreground" />;
  if (status === "completed") return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />;
  return <XCircle className="h-3.5 w-3.5 text-destructive" />;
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
  const { agentId } = useParams<{ agentId: string }>();
  const navigate = useNavigate();
  const { data: agent, isLoading, isError } = useAgent(agentId);
  const { data: runs = [] } = useAgentTasksByAgent(agentId);
  const del = useDeleteAgent();
  const [editOpen, setEditOpen] = useState(false);
  const [logRunId, setLogRunId] = useState<string | null>(null);
  const logRun = logRunId ? runs.find((r) => r.id === logRunId) ?? null : null;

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
  const tools = config?.tools ?? [];

  async function handleDelete() {
    if (!agentId) return;
    if (!window.confirm(t("agentDetail.confirmDelete"))) return;
    await del.mutateAsync(agentId);
    navigate("/");
  }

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
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => setEditOpen(true)}>
            <Pencil className="h-3.5 w-3.5" />
            {t("common.edit")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleDelete}
            disabled={del.isPending}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t("common.delete")}
          </Button>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-6 py-4">
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">
            {t("agentDetail.recentRuns")}{" "}
            <span className="text-xs text-muted-foreground/70">({runs.length})</span>
          </h2>
          {runs.length === 0 ? (
            <div className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
              {t("agentDetail.noRuns")}
            </div>
          ) : (
            <ul className="flex flex-col gap-1">
              {[...runs]
                .sort((a, b) => {
                  // Latest activity per run: completion → start → queue.
                  // A still-running run bubbles to the top against an old
                  // completed one because its startedAt is recent.
                  const at = a.completedAt ?? a.startedAt ?? a.createdAt ?? "";
                  const bt = b.completedAt ?? b.startedAt ?? b.createdAt ?? "";
                  return bt.localeCompare(at);
                })
                .slice(0, 20)
                .map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setLogRunId(r.id)}
                      className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition hover:bg-accent/40"
                    >
                      <StatusIcon status={r.status} />
                      <span className="flex-1 truncate text-foreground">
                        {r.summary ?? r.error ?? r.taskId?.slice(0, 12) ?? r.id.slice(0, 12)}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {formatTime(r.completedAt ?? r.startedAt ?? r.createdAt)}
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">
            {t("agentDetail.systemPrompt")}
          </h2>
          {config?.systemPrompt ? (
            <pre className="whitespace-pre-wrap rounded-md border border-border bg-card/40 px-4 py-3 text-xs leading-relaxed text-foreground">
              {config.systemPrompt}
            </pre>
          ) : (
            <p className="text-xs text-muted-foreground">{t("agentDetail.noSystemPrompt")}</p>
          )}
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">
            {t("agentDetail.tools")}{" "}
            <span className="text-xs text-muted-foreground/70">({tools.length})</span>
          </h2>
          {tools.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("agentDetail.noTools")}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {tools.map((tool) => (
                <Badge key={tool} variant="outline" className="text-xs">
                  {tool}
                </Badge>
              ))}
            </div>
          )}
        </section>

        <section className="flex flex-col gap-2">
          <AgentMemoryPanel agentId={agentId} />
        </section>

        <section className="flex flex-col gap-2">
          <AgentSkillsPanel agentId={agentId} />
        </section>
      </div>

      <AgentFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        mode="edit"
        agent={agent}
      />

      <Dialog open={!!logRunId} onOpenChange={(o) => !o && setLogRunId(null)}>
        <DialogContent
          className="flex h-[85vh] max-h-[85vh] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
          aria-describedby={undefined}
        >
          <DialogHeader className="flex flex-row items-center gap-3 border-b border-border px-6 py-4">
            <DialogTitle className="flex flex-1 items-center gap-2 text-base">
              {logRun && <StatusIcon status={logRun.status} />}
              <span className="truncate">
                {logRun?.summary ?? logRun?.error ?? t("agentDetail.recentRuns")}
              </span>
            </DialogTitle>
            {logRun && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatTime(logRun.completedAt ?? logRun.startedAt ?? logRun.createdAt)}
              </span>
            )}
          </DialogHeader>
          {logRunId && (
            <AgentTaskLogFeed
              agentTaskId={logRunId}
              defaultToolExpanded={false}
              showJumpToEnd
              className="min-h-0 flex-1"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
