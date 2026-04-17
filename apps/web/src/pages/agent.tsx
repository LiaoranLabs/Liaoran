import { AgentMemoryPanel } from "@/components/agent/agent-memory-panel";
import { AgentSkillsPanel } from "@/components/agent/agent-skills-panel";
import { ProviderModelSelector } from "@/components/agent/provider-model-selector";
import { ToolMultiSelect } from "@/components/agent/tool-multi-select";
import { AgentTaskLogFeed } from "@/components/agent/agent-task-log-feed";
import { CardDetailModal } from "@/components/board/card-detail-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  type Agent,
  type AgentTask,
  useAgents,
  useUpdateAgent,
  useAvailableTools,
  useAgentTasksByAgent,
} from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";
import { parseUTC } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Loader2,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";

// ─── Edit form ──────────────────────────────────────────

function formatSelectedTools(locale: string, count: number) {
  return locale === "zh-CN"
    ? `已选择 ${count} 个工具`
    : `${count} tool${count !== 1 ? "s" : ""} selected`;
}

function AgentEditForm({ agent, projectId }: { agent: Agent; projectId: string }) {
  const { locale, t } = useI18n();
  const updateAgent = useUpdateAgent(projectId);
  const { data: tools = [] } = useAvailableTools();

  const [name, setName] = useState(agent.name);
  const [persona, setPersona] = useState(agent.botConfig?.persona ?? "");
  const [provider, setProvider] = useState<string>(agent.botConfig?.provider ?? "ollama");
  const [model, setModel] = useState(agent.botConfig?.model ?? "");
  const [systemPrompt, setSystemPrompt] = useState(agent.botConfig?.systemPrompt ?? "");
  const [selectedTools, setSelectedTools] = useState<string[]>(agent.botConfig?.tools ?? []);

  useEffect(() => {
    setName(agent.name);
    setPersona(agent.botConfig?.persona ?? "");
    setProvider(agent.botConfig?.provider ?? "ollama");
    setModel(agent.botConfig?.model ?? "");
    setSystemPrompt(agent.botConfig?.systemPrompt ?? "");
    setSelectedTools(agent.botConfig?.tools ?? []);
  }, [agent]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !model.trim()) return;
    await updateAgent.mutateAsync({
      id: agent.id,
      name: name.trim(),
      provider,
      model: model.trim(),
      persona: persona.trim(),
      systemPrompt,
      tools: selectedTools,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label>{t("agent.name")}</Label>
        <Input value={name} onChange={(e) => setName(e.target.value)} required />
      </div>
      <div className="flex flex-col gap-2">
        <Label>{t("agent.persona")}</Label>
        <Input value={persona} onChange={(e) => setPersona(e.target.value)} />
      </div>
      <ProviderModelSelector
        provider={provider}
        onProviderChange={(p) => { setProvider(p); setModel(""); }}
        model={model}
        onModelChange={setModel}
      />
      <div className="flex flex-col gap-2">
        <Label>{t("agent.systemPrompt")}</Label>
        <Textarea value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} rows={6} />
      </div>
      <div className="flex flex-col gap-2">
        <ToolMultiSelect
          selectedTools={selectedTools}
          onChange={setSelectedTools}
          availableTools={tools}
          label={t("agent.tools")}
        />
        <p className="text-xs text-muted-foreground">{formatSelectedTools(locale, selectedTools.length)}</p>
      </div>
      <Button type="submit" disabled={updateAgent.isPending || !model.trim()}>
        {updateAgent.isPending ? t("agent.saving") : t("agent.save")}
      </Button>

      <hr className="my-2 border-border" />
      <AgentSkillsPanel agentId={agent.id} projectId={projectId} />
      <hr className="my-2 border-border" />
      <AgentMemoryPanel agentId={agent.id} projectId={projectId} />
    </form>
  );
}

// ─── Task row ───────────────────────────────────────────

const STATUS_ICON: Record<string, React.ReactNode> = {
  completed: <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />,
  failed: <XCircle className="h-3.5 w-3.5 text-red-500" />,
  running: <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" />,
  pending: <Clock className="h-3.5 w-3.5 text-muted-foreground" />,
};

function getStatusLabel(
  t: (key: "agent.completed" | "agent.failed" | "agent.running" | "agent.pending") => string,
  status: string
): string {
  switch (status) {
    case "completed":
      return t("agent.completed");
    case "failed":
      return t("agent.failed");
    case "running":
      return t("agent.running");
    case "pending":
      return t("agent.pending");
    default:
      return status;
  }
}

function formatRelativeTime(dateStr: string, locale: string): string {
  const now = Date.now();
  const then = parseUTC(dateStr).getTime();
  const diff = now - then;
  const mins = Math.floor(diff / 60000);
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (mins < 1) return formatter.format(0, "minute");
  if (mins < 60) return formatter.format(-mins, "minute");
  const hours = Math.floor(mins / 60);
  if (hours < 24) return formatter.format(-hours, "hour");
  const days = Math.floor(hours / 24);
  return formatter.format(-days, "day");
}

function formatLocalTime(dateStr: string, locale: string): string {
  return parseUTC(dateStr).toLocaleString(locale);
}

function TaskRow({ task }: { task: AgentTask }) {
  const { locale, t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const openCardDetail = useUiStore((s) => s.openCardDetail);

  return (
    <div className="rounded-md border border-border overflow-hidden">
      <div className="flex w-full items-center gap-2 px-3 py-2 hover:bg-muted/50 transition-colors">
        <button
          type="button"
          className="flex flex-1 min-w-0 items-center gap-2 text-left"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
          {STATUS_ICON[task.status] ?? STATUS_ICON.pending}
          <span className="flex-1 min-w-0 truncate text-sm">
            {task.cardName ?? task.summary ?? `${t("agent.taskPrefix")} ${task.id.slice(0, 8)}`}
          </span>
        </button>
        {task.cardId && (
          <button
            type="button"
            className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            onClick={() => openCardDetail(task.cardId!)}
            title={t("agent.openCard")}
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        )}
        <Badge variant="outline" className="text-[10px] shrink-0">
          {getStatusLabel(t, task.status)}
        </Badge>
        <span className="text-[11px] text-muted-foreground shrink-0" title={formatLocalTime(task.createdAt, locale)}>
          {formatRelativeTime(task.createdAt, locale)}
        </span>
      </div>
      {expanded && (
        <div className="border-t border-border">
          {task.summary && (
            <div className="px-3 py-2 text-xs text-muted-foreground border-b border-border">
              {task.summary}
            </div>
          )}
          {task.error && (
            <div className="px-3 py-2 text-xs text-red-400 border-b border-border">
              {task.error}
            </div>
          )}
          <AgentTaskLogFeed
            taskId={task.id}
            className="max-h-[400px]"
            defaultToolExpanded={false}
          />
          {task.totalCost != null && (
            <div className="flex items-center gap-3 px-3 py-1.5 border-t border-border text-[11px] text-muted-foreground">
              <span>{t("agent.cost")}: ${task.totalCost.toFixed(4)}</span>
              {task.turnCount != null && <span>{t("agent.turns")}: {task.turnCount}</span>}
              {task.modelId && <span>{t("agent.model")}: {task.modelId}</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Activity feed ──────────────────────────────────────

function AgentActivityFeed({ agentId }: { agentId: string }) {
  const { t } = useI18n();
  const { data: tasks, isLoading } = useAgentTasksByAgent(agentId);

  if (isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-10 w-full rounded-md" />
        ))}
      </div>
    );
  }

  if (!tasks || tasks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-12 text-center">
        <Bot className="mb-3 h-8 w-8 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">{t("agent.noActivity")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {tasks.map((task) => (
        <TaskRow key={task.id} task={task} />
      ))}
    </div>
  );
}

// ─── Page ───────────────────────────────────────────────

export default function AgentPage() {
  const { projectId, agentId } = useParams<{ projectId: string; agentId: string }>();
  const { t } = useI18n();
  const { data: agents, isLoading } = useAgents();

  const agent = agents?.find((a) => a.id === agentId);

  if (isLoading) {
    return (
      <div className="space-y-6 p-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Skeleton className="h-96 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      </div>
    );
  }

  if (!agent || !projectId || !agentId) {
    return (
      <div className="p-6">
        <p className="text-muted-foreground">{t("agent.notFound")}</p>
        <Link to={`/projects/${projectId}/settings`} className="text-sm text-primary hover:underline mt-2 inline-block">
          {t("agent.backToProjectSettings")}
        </Link>
      </div>
    );
  }

  return (
    <div className="p-6">
      {/* Header */}
      <div className="mb-6 flex items-center gap-3">
        <Link
          to={`/projects/${projectId}/settings`}
          className="rounded-md p-1 hover:bg-muted transition-colors"
        >
          <ArrowLeft className="h-5 w-5 text-muted-foreground" />
        </Link>
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-primary/70" />
          <h2 className="text-xl font-semibold">{agent.name}</h2>
        </div>
        {agent.botConfig?.persona && (
          <Badge variant="secondary" className="text-xs">
            {agent.botConfig.persona}
          </Badge>
        )}
      </div>

      {/* Two-column layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Left: Edit form */}
        <div>
          <h3 className="mb-4 text-sm font-medium text-muted-foreground uppercase tracking-wider">
            {t("agent.configuration")}
          </h3>
          <AgentEditForm agent={agent} projectId={projectId} />
        </div>

        {/* Right: Activity feed */}
        <div>
          <h3 className="mb-4 text-sm font-medium text-muted-foreground uppercase tracking-wider">
            {t("agent.activity")}
          </h3>
          <AgentActivityFeed agentId={agentId} />
        </div>
      </div>
      <CardDetailModal />
    </div>
  );
}
