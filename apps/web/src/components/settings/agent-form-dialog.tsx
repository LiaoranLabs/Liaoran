import type { BotConfig } from "@liaoran/shared";
import { useEffect, useState } from "react";
import { AgentSkillsPanel } from "@/components/agent/agent-skills-panel";
import { ProviderModelSelector } from "@/components/agent/provider-model-selector";
import { ToolMultiSelect } from "@/components/agent/tool-multi-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  useAvailableTools,
  useCreateAgent,
  useUpdateAgent,
  type AgentSummary,
} from "@/hooks/use-agents";
import { usePersonas, type Persona } from "@/hooks/use-personas";
import { useI18n } from "@/lib/i18n";

type Mode = "create" | "edit";

interface AgentFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: Mode;
  agent?: AgentSummary;
  /** Fires after a successful create. Receives the new agent. */
  onCreated?: (agent: AgentSummary) => void;
}

export function AgentFormDialog({
  open,
  onOpenChange,
  mode,
  agent,
  onCreated,
}: AgentFormDialogProps) {
  const { t } = useI18n();
  const { data: personas = [] } = usePersonas();
  const { data: availableTools = [] } = useAvailableTools();
  const create = useCreateAgent();
  const update = useUpdateAgent();
  const isPending = mode === "create" ? create.isPending : update.isPending;

  const [presetKey, setPresetKey] = useState<string>("");
  const [name, setName] = useState("");
  const [persona, setPersona] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [selectedTools, setSelectedTools] = useState<string[]>([]);
  const [provider, setProvider] = useState<string>("");
  const [model, setModel] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const cfg = agent?.botConfig;
    setPresetKey("");
    setName(agent?.name ?? "");
    setPersona(cfg?.persona ?? "");
    setSystemPrompt(cfg?.systemPrompt ?? "");
    setSelectedTools(cfg?.tools ?? []);
    setProvider(cfg?.provider ?? "");
    setModel(cfg?.model ?? "");
    setError(null);
  }, [open, agent?.id]);

  function applyPreset(preset: Persona) {
    setPresetKey(preset.key);
    setName(preset.persona);
    setPersona(preset.key);
    setSystemPrompt(preset.systemPrompt);
    setSelectedTools(preset.tools);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !persona.trim()) return;

    const onError = (err: unknown) =>
      setError(err instanceof Error ? err.message : String(err));

    if (mode === "create") {
      create.mutate(
        {
          name: name.trim(),
          persona: persona.trim(),
          systemPrompt,
          tools: selectedTools,
          provider: (provider || undefined) as BotConfig["provider"],
          model: model || undefined,
        },
        {
          onSuccess: (created) => {
            onCreated?.(created);
            onOpenChange(false);
          },
          onError,
        },
      );
    } else if (agent) {
      const onSuccess = () => onOpenChange(false);
      update.mutate(
        {
          agentId: agent.id,
          name: name.trim(),
          persona: persona.trim(),
          systemPrompt,
          tools: selectedTools,
          provider: (provider || undefined) as BotConfig["provider"],
          model: model || undefined,
        },
        { onSuccess, onError },
      );
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {mode === "create"
              ? t("settings.agent.add")
              : `${t("settings.agent.edit")}: ${agent?.name ?? ""}`}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          {mode === "create" && personas.length > 0 && (
            <div className="flex flex-col gap-2">
              <Label>{t("settings.agent.loadPreset")}</Label>
              <Select
                value={presetKey}
                onValueChange={(v) => {
                  const preset = personas.find((p) => p.key === v);
                  if (preset) applyPreset(preset);
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder={t("settings.agent.pickPersona")} />
                </SelectTrigger>
                <SelectContent>
                  {personas.map((p) => (
                    <SelectItem key={p.key} value={p.key}>
                      {p.persona}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <Label htmlFor="agent-name">{t("settings.agent.name")}</Label>
            <Input
              id="agent-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus={mode === "create"}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="agent-persona">{t("settings.agent.persona")}</Label>
            <Input
              id="agent-persona"
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
              required
            />
          </div>

          <ProviderModelSelector
            provider={provider}
            onProviderChange={(p) => {
              setProvider(p);
              setModel("");
            }}
            model={model}
            onModelChange={setModel}
          />

          <div className="flex flex-col gap-2">
            <Label htmlFor="agent-system-prompt">{t("settings.agent.systemPrompt")}</Label>
            <Textarea
              id="agent-system-prompt"
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              rows={6}
            />
          </div>

          <ToolMultiSelect
            selectedTools={selectedTools}
            onChange={setSelectedTools}
            availableTools={availableTools}
          />

          {mode === "edit" && agent && (
            <>
              <hr className="border-border" />
              <AgentSkillsPanel agentId={agent.id} />
            </>
          )}

          {error && <p className="text-xs text-destructive">{error}</p>}
          {mode === "create" && (
            <p className="text-[11px] text-muted-foreground">
              {t("settings.agent.createHint")}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!name.trim() || !persona.trim() || isPending}
            >
              {isPending
                ? t("common.saving")
                : mode === "create"
                  ? t("settings.agent.create")
                  : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
