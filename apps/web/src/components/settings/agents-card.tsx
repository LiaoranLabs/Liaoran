import { Bot, Plus, Trash2 } from "lucide-react";
import { getAgentDisplayName } from "@liaoran/shared/agent/display-name";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  useAgents,
  useDeleteAgent,
  type AgentSummary,
} from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";
import { AgentFormDialog } from "./agent-form-dialog";

export function AgentsCard() {
  const { t } = useI18n();
  const { data: agents = [], isLoading } = useAgents();
  const [createOpen, setCreateOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<AgentSummary | null>(null);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-primary" />
              {t("settings.agents")}
            </CardTitle>
            <CardDescription>{t("settings.agentsDescription")}</CardDescription>
          </div>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            {t("settings.agent.add")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : agents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("settings.agent.none")}</p>
        ) : (
          agents.map((agent) => (
            <AgentRow
              key={agent.id}
              agent={agent}
              onEdit={() => setEditingAgent(agent)}
            />
          ))
        )}
      </CardContent>

      <AgentFormDialog mode="create" open={createOpen} onOpenChange={setCreateOpen} />
      <AgentFormDialog
        mode="edit"
        open={!!editingAgent}
        onOpenChange={(open) => !open && setEditingAgent(null)}
        agent={editingAgent ?? undefined}
      />
    </Card>
  );
}

function AgentRow({
  agent,
  onEdit,
}: {
  agent: AgentSummary;
  onEdit: () => void;
}) {
  const { t } = useI18n();
  const del = useDeleteAgent();
  const cfg = agent.botConfig;
  const isBound = !!(cfg?.provider && cfg?.model);
  const displayName = getAgentDisplayName(agent, t("brand.agentName"));

  function handleDelete(e: React.MouseEvent) {
    e.stopPropagation();
    if (!window.confirm(t("settings.agent.deleteConfirm"))) return;
    del.mutate(agent.id);
  }

  return (
    <div className="flex items-center gap-2 rounded-md border border-border px-4 py-3 hover:bg-accent/30">
      <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-left">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{displayName}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            {cfg?.persona ?? "—"}
          </span>
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {isBound ? `${cfg!.provider} · ${cfg!.model}` : t("settings.agent.unbound")}
        </div>
      </button>
      <button
        type="button"
        onClick={handleDelete}
        disabled={del.isPending}
        className="text-muted-foreground hover:text-destructive disabled:opacity-50"
        title={t("settings.agent.delete")}
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}
