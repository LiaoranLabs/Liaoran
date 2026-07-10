import type { BotConfig } from "@liaoran/shared";
import { ChevronRight } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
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
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { UpgradeDialog } from "@/components/billing/upgrade-dialog";
import { getApiQuotaError, formatQuotaError } from "@/lib/billing-errors";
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
  if (!open) return null;
  return (
    <MountedAgentFormDialog
      open={open}
      onOpenChange={onOpenChange}
      mode={mode}
      agent={agent}
      onCreated={onCreated}
    />
  );
}

function MountedAgentFormDialog({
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
  const { data: billingUsage } = useBillingUsage();
  const [upgradePrompt, setUpgradePrompt] = useState<string | null>(null);

  // The plan doesn't include custom agents — don't even open the create
  // form; show the upgrade dialog straight away. (Editing an existing
  // agent stays allowed.) Only gate once we positively know the flag is
  // off; while usage is loading, fall through and let the create attempt's
  // 402 handler catch it.
  if (mode === "create" && billingUsage?.features.customAgents === false) {
    return (
      <UpgradeDialog
        open={open}
        onOpenChange={onOpenChange}
        description={t("billing.limit.featureNotInPlan")}
      />
    );
  }

  const formKey = [
    open ? "open" : "closed",
    mode,
    agent?.id ?? "new",
    aiDefault?.provider ?? "",
    aiDefault?.model ?? "",
  ].join(":");

  return (
    <>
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
            onQuotaError={(message) => {
              // Plan doesn't include custom agents — close the form and
              // surface the upgrade dialog instead of an inline error.
              onOpenChange(false);
              setUpgradePrompt(message);
            }}
          />
        </DialogContent>
      </Dialog>
      <UpgradeDialog
        open={upgradePrompt !== null}
        onOpenChange={(o) => {
          if (!o) setUpgradePrompt(null);
        }}
        description={upgradePrompt ?? ""}
      />
    </>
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
  onQuotaError,
}: {
  mode: Mode;
  agent?: AgentSummary;
  personas: Persona[];
  availableTools: ToolOption[];
  aiDefault: AiDefault;
  onOpenChange: (open: boolean) => void;
  onCreated?: (agent: AgentSummary) => void;
  onQuotaError: (message: string) => void;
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
  const [selectedTools, setSelectedTools] = useState<string[]>(
    cfg?.tools ?? [],
  );
  const [provider] = useState<string>(cfg?.provider ?? "");
  const [model] = useState(cfg?.model ?? "");
  const [promptOpen, setPromptOpen] = useState(false);
  // The provider/model picker is intentionally hidden from the persona
  // dialog. Keep the internal values so saving an existing agent does
  // not accidentally clear a real override, while env-default values
  // still collapse back to server-managed defaults.
  const [customizeProvider] = useState(() =>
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

    const onError = (err: unknown) => {
      const quotaError = getApiQuotaError(err);
      if (quotaError) {
        onQuotaError(formatQuotaError(t, err) ?? quotaError.error);
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
    };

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
