import type { BotConfig } from "@liaoran/shared";
import { ChevronRight } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { ProviderModelSelector } from "@/components/agent/provider-model-selector";
import { ToolMultiSelect } from "@/components/agent/tool-multi-select";
import type { ToolOption } from "@/components/agent/tool-multi-select.helpers";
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
import { cn } from "@/lib/utils";

type Mode = "create" | "edit";

interface AgentFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: Mode;
  agent?: AgentSummary;
  /** Fires after a successful create. Receives the new agent. */
  onCreated?: (agent: AgentSummary) => void;
}

function FoldableSection({
  title,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-md border border-border bg-background">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm font-medium transition-colors hover:bg-accent/40"
      >
        <span>{title}</span>
        <ChevronRight
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
      </button>
      {open && <div className="border-t border-border p-3">{children}</div>}
    </section>
  );
}

function interp(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, k) =>
    k in vars ? String(vars[k]) : `{${k}}`,
  );
}

type AiDefault = { provider: string; model: string } | null | undefined;

function shouldCustomizeProvider(
  cfg: BotConfig | null | undefined,
  aiDefault: AiDefault,
) {
  if (!aiDefault) return true;
  if (!cfg?.provider && !cfg?.model) return false;
  return !(cfg.provider === aiDefault.provider && cfg.model === aiDefault.model);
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
  const { data: aiDefault } = useAiProviderDefault();
  const formKey = [
    open ? "open" : "closed",
    mode,
    agent?.id ?? "new",
    aiDefault?.provider ?? "",
    aiDefault?.model ?? "",
  ].join(":");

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
        <AgentFormContent
          key={formKey}
          mode={mode}
          agent={agent}
          personas={personas}
          availableTools={availableTools}
          aiDefault={aiDefault}
          onOpenChange={onOpenChange}
          onCreated={onCreated}
        />
      </DialogContent>
    </Dialog>
  );
}

function AgentFormContent({
  mode,
  agent,
  personas,
  availableTools,
  aiDefault,
  onOpenChange,
  onCreated,
}: {
  mode: Mode;
  agent?: AgentSummary;
  personas: Persona[];
  availableTools: ToolOption[];
  aiDefault: AiDefault;
  onOpenChange: (open: boolean) => void;
  onCreated?: (agent: AgentSummary) => void;
}) {
  const { t } = useI18n();
  const create = useCreateAgent();
  const update = useUpdateAgent();
  const isPending = mode === "create" ? create.isPending : update.isPending;
  const cfg = agent?.botConfig;
  const [presetKey, setPresetKey] = useState<string>("");
  const [name, setName] = useState(agent?.name ?? "");
  const [persona, setPersona] = useState(cfg?.persona ?? "");
  const [systemPrompt, setSystemPrompt] = useState(cfg?.systemPrompt ?? "");
  const [selectedTools, setSelectedTools] = useState<string[]>(cfg?.tools ?? []);
  const [provider, setProvider] = useState<string>(cfg?.provider ?? "");
  const [model, setModel] = useState(cfg?.model ?? "");
  const [promptOpen, setPromptOpen] = useState(false);
  // Hide the provider/model picker when the deploy ships an AI_PROVIDER
  // default AND the agent isn't overriding it. The server-side
  // applyProviderFallback fills the same default into agent.botConfig
  // when no override is set, so "agent's value matches env default" is
  // treated as "using default" — clicking Customize reveals the picker.
  const [customizeProvider, setCustomizeProvider] = useState(() =>
    shouldCustomizeProvider(cfg, aiDefault),
  );
  const [error, setError] = useState<string | null>(null);
  const defaultPersonaKeys = new Set([
    "liaoran",
    "developer",
    "manager",
    ...personas.map((p) => p.key),
  ]);
  const isSystemDefaultPersona = defaultPersonaKeys.has(persona);

  function applyPreset(preset: Persona) {
    setPresetKey(preset.key);
    setName(preset.persona);
    setPersona(preset.key);
    setSystemPrompt(preset.systemPrompt);
    setSelectedTools(preset.tools);
  }

  function submit(e: FormEvent) {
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

  return (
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

      <FoldableSection
        title={t("settings.agent.systemPrompt")}
        open={promptOpen}
        onOpenChange={setPromptOpen}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="agent-system-prompt" className="sr-only">
            {t("settings.agent.systemPrompt")}
          </Label>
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
      </FoldableSection>

      <ToolMultiSelect
        selectedTools={selectedTools}
        onChange={setSelectedTools}
        availableTools={availableTools}
        disabled={isSystemDefaultPersona}
      />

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
  );
}
