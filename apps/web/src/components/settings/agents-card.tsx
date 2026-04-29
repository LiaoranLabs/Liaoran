import { Bot, ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { BotConfig } from "@liaoran/shared";
import { useAgents, useUpdateAgent, type AgentSummary } from "@/hooks/use-agents";
import { useProviders, useProviderModels } from "@/hooks/use-providers";
import { useI18n } from "@/lib/i18n";

export function AgentsCard() {
  const { t } = useI18n();
  const { data: agents = [], isLoading } = useAgents();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-primary" />
          {t("settings.agents")}
        </CardTitle>
        <CardDescription>{t("settings.agentsDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : agents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("settings.agent.none")}</p>
        ) : (
          agents.map((agent) => <AgentRow key={agent.id} agent={agent} />)
        )}
      </CardContent>
    </Card>
  );
}

function AgentRow({ agent }: { agent: AgentSummary }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const cfg = agent.botConfig;
  const isBound = !!(cfg?.provider && cfg?.model);

  return (
    <div className="rounded-md border border-border">
      <button
        type="button"
        onClick={() => setExpanded((x) => !x)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-accent/30"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">{agent.name}</span>
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {cfg?.persona ?? "—"}
            </span>
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {isBound ? `${cfg!.provider} · ${cfg!.model}` : t("settings.agent.unbound")}
          </div>
        </div>
        {expanded ? (
          <ChevronUp className="h-4 w-4 text-muted-foreground" />
        ) : (
          <ChevronDown className="h-4 w-4 text-muted-foreground" />
        )}
      </button>
      {expanded && <AgentEditForm agent={agent} />}
    </div>
  );
}

function AgentEditForm({ agent }: { agent: AgentSummary }) {
  const { t } = useI18n();
  const cfg = agent.botConfig;
  const update = useUpdateAgent();
  const { data: providers = [] } = useProviders();
  const configured = providers.filter((p) => p.configured);

  const [provider, setProvider] = useState<string>(cfg?.provider ?? "");
  const [model, setModel] = useState<string>(cfg?.model ?? "");
  const [workspace, setWorkspace] = useState<string>(cfg?.defaultWorkspacePath ?? "");
  const [saved, setSaved] = useState(false);

  const { data: models = [], isFetching: modelsLoading } = useProviderModels(provider || null);

  function save() {
    setSaved(false);
    update.mutate(
      {
        agentId: agent.id,
        provider: (provider || undefined) as BotConfig["provider"],
        model: model || undefined,
        defaultWorkspacePath: workspace.trim() ? workspace.trim() : null,
      },
      {
        onSuccess: () => {
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        },
      },
    );
  }

  const noConfiguredProviders = configured.length === 0;

  return (
    <div className="space-y-3 border-t border-border bg-muted/10 px-4 py-3">
      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          {t("settings.agent.provider")}
        </label>
        {noConfiguredProviders ? (
          <p className="text-xs text-amber-400">
            {t("settings.agent.noConfiguredProviders")}
          </p>
        ) : (
          <Select
            value={provider}
            onValueChange={(v) => {
              setProvider(v);
              setModel("");
            }}
          >
            <SelectTrigger className="h-8 text-sm">
              <SelectValue placeholder={t("settings.agent.pickProvider")} />
            </SelectTrigger>
            <SelectContent>
              {configured.map((p) => (
                <SelectItem key={p.name} value={p.name}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          {t("settings.agent.model")}
        </label>
        <Select
          value={model}
          onValueChange={setModel}
          disabled={!provider || modelsLoading || models.length === 0}
        >
          <SelectTrigger className="h-8 text-sm">
            <SelectValue
              placeholder={
                !provider
                  ? t("settings.agent.pickProviderFirst")
                  : modelsLoading
                    ? t("common.loading")
                    : t("settings.agent.pickModel")
              }
            />
          </SelectTrigger>
          <SelectContent>
            {models.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          {t("settings.agent.defaultWorkspace")}
        </label>
        <Input
          value={workspace}
          onChange={(e) => setWorkspace(e.target.value)}
          placeholder="/Users/you/work"
          className="h-8 text-sm"
        />
        <p className="mt-1 text-[10px] text-muted-foreground">
          {t("settings.agent.workspaceHint")}
        </p>
      </div>

      <div className="flex items-center justify-end gap-2">
        {saved && <span className="text-xs text-emerald-400">{t("settings.agent.saved")}</span>}
        <Button size="sm" onClick={save} disabled={update.isPending}>
          {update.isPending ? t("common.saving") : t("common.save")}
        </Button>
      </div>
    </div>
  );
}
