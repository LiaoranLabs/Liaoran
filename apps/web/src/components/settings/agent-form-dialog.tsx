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
import { Textarea } from "@/components/ui/textarea";
import {
  useAvailableTools,
  useCreateAgent,
  useUpdateAgent,
  type AgentSummary,
} from "@/hooks/use-agents";
import { usePersonas, type Persona } from "@/hooks/use-personas";
import { useAiProviderDefault } from "@/hooks/use-providers";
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

  const { data: aiDefault } = useAiProviderDefault();
  const [presetKey, setPresetKey] = useState<string>("");
  const [name, setName] = useState("");
  const [persona, setPersona] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [selectedTools, setSelectedTools] = useState<string[]>([]);
  const [provider, setProvider] = useState<string>("");
  const [model, setModel] = useState("");
  // Hide the provider/model picker when the deploy ships an AI_PROVIDER
  // default AND the agent isn't overriding it. The server-side
  // applyProviderFallback fills the same default into agent.botConfig
  // when no override is set, so "agent's value matches env default" is
  // treated as "using default" — clicking Customize reveals the picker.
  const [customizeProvider, setCustomizeProvider] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const defaultPersonaKeys = new Set([
    "liaoran",
    "developer",
    "manager",
    ...personas.map((p) => p.key),
  ]);
  const isSystemDefaultPersona = defaultPersonaKeys.has(persona);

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
    // Decide initial customize-mode from the agent's current binding.
    // Without an env default, always show the picker. With one, show
    // the picker only when the agent diverges from it.
    if (!aiDefault) {
      setCustomizeProvider(true);
    } else if (!cfg?.provider && !cfg?.model) {
      setCustomizeProvider(false);
    } else {
      const matchesDefault =
        cfg.provider === aiDefault.provider && cfg.model === aiDefault.model;
      setCustomizeProvider(!matchesDefault);
    }
    setError(null);
  }, [open, agent?.id, aiDefault?.provider, aiDefault?.model]);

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

    // When the user is on "use server default" mode, clear out
    // provider/model so the server's applyProviderFallback drives
    // the binding. Saving the env-default values explicitly would
    // freeze them — the user would silently miss future AI_PROVIDER
    // changes.
    const providerOut = customizeProvider
      ? (provider || undefined)
      : undefined;
    const modelOut = customizeProvider ? (model || undefined) : undefined;
    const promptToolsPayload = isSystemDefaultPersona
      ? {}
      : {
          systemPrompt,
          tools: selectedTools,
        };

    if (mode === "create") {
      create.mutate(
        {
          name: name.trim(),
          persona: persona.trim(),
          ...promptToolsPayload,
          provider: providerOut as BotConfig["provider"],
          model: modelOut,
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
          ...promptToolsPayload,
          provider: providerOut as BotConfig["provider"],
          model: modelOut,
        },
        { onSuccess, onError },
      );
    }
  }

  function interp(
    template: string,
    vars: Record<string, string | number>,
  ): string {
    return template.replace(/\{(\w+)\}/g, (_, k) =>
      k in vars ? String(vars[k]) : `{${k}}`,
    );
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
              <div className="flex flex-wrap gap-1.5">
                {personas.map((p) => {
                  const active = presetKey === p.key;
                  return (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => applyPreset(p)}
                      className={`rounded-full border px-2.5 py-1 text-xs transition ${
                        active
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-background hover:bg-accent"
                      }`}
                    >
                      {p.persona}
                    </button>
                  );
                })}
              </div>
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

          {aiDefault && !customizeProvider ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/20 px-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="truncate text-foreground">
                  {interp(t("settings.agent.usingServerDefault"), {
                    provider: aiDefault.provider,
                    model: aiDefault.model,
                  })}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  // Seed with the env default so the picker opens
                  // pre-filled; the user can change either field.
                  setProvider(aiDefault.provider);
                  setModel(aiDefault.model);
                  setCustomizeProvider(true);
                }}
              >
                {t("settings.agent.customizeProvider")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <ProviderModelSelector
                provider={provider}
                onProviderChange={(p) => {
                  setProvider(p);
                  setModel("");
                }}
                model={model}
                onModelChange={setModel}
              />
              {aiDefault && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="self-start text-xs"
                  onClick={() => {
                    setProvider("");
                    setModel("");
                    setCustomizeProvider(false);
                  }}
                >
                  {t("settings.agent.useServerDefault")}
                </Button>
              )}
            </div>
          )}

          <div className="flex flex-col gap-2">
            <Label htmlFor="agent-system-prompt">{t("settings.agent.systemPrompt")}</Label>
            <Textarea
              id="agent-system-prompt"
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              rows={6}
              disabled={isSystemDefaultPersona}
            />
            {isSystemDefaultPersona && (
              <p className="text-xs text-muted-foreground">
                {t("settings.agent.defaultPersonaManaged")}
              </p>
            )}
          </div>

          <ToolMultiSelect
            selectedTools={selectedTools}
            onChange={setSelectedTools}
            availableTools={availableTools}
            disabled={isSystemDefaultPersona}
          />

          {mode === "edit" && agent && (
            <>
              <hr className="border-border" />
              <AgentSkillsPanel agentId={agent.id} />
            </>
          )}

          {error && <p className="text-xs text-destructive">{error}</p>}
          {mode === "create" && (
            <p className="text-xs text-muted-foreground">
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
