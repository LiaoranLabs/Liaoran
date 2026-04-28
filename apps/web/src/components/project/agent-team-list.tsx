import { AgentMemoryPanel } from "@/components/agent/agent-memory-panel";
import { AgentSkillsPanel } from "@/components/agent/agent-skills-panel";
import { ToolMultiSelect } from "@/components/agent/tool-multi-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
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
import { type Agent, useUpdateAgent, useAvailableTools } from "@/hooks/use-agents";
import { ProviderModelSelector } from "@/components/agent/provider-model-selector";
import { useI18n } from "@/lib/i18n";
import { usePersonas, type Persona } from "@/hooks/use-personas";
import { useCreateProjectAgent } from "@/hooks/use-project-agents";
import {
  useProjectAgents,
  useRemoveProjectAgent,
} from "@/hooks/use-project-agents";
import { Bot, Crown, Pencil, UserPlus, X } from "lucide-react";
import { useEffect, useState } from "react";

function formatPersona(persona?: string | null, fallback?: string) {
  if (!persona) return fallback ?? "Unknown persona";
  return persona
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

interface AgentFormInit {
  name: string;
  persona: string;
  provider: string;
  model: string;
  systemPrompt: string;
  tools: string[];
  thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
}

/**
 * Unified agent dialog — handles "Edit Agent" and "Create Agent" modes.
 */
export function AgentFormDialog({
  agent,
  projectId,
  mode,
  open,
  onOpenChange,
  initial,
}: {
  agent?: Agent;
  projectId?: string;
  mode: "edit" | "create";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: AgentFormInit;
}) {
  const { locale, t } = useI18n();
  const init = initial ?? {
    name: agent?.name ?? "",
    persona: agent?.botConfig?.persona ?? "",
    provider: agent?.botConfig?.provider ?? "ollama",
    model: agent?.botConfig?.model ?? "",
    systemPrompt: agent?.botConfig?.systemPrompt ?? "",
    tools: agent?.botConfig?.tools ?? [],
    thinkingLevel: agent?.botConfig?.thinkingLevel ?? "medium",
  };

  const updateAgent = useUpdateAgent(projectId ?? "");
  const createProjectAgent = useCreateProjectAgent(projectId ?? "");
  const { data: personas = [] } = usePersonas();
  const { data: tools = [] } = useAvailableTools();
  const [presetKey, setPresetKey] = useState("");

  const [name, setName] = useState(init.name);
  const [persona, setPersona] = useState(init.persona);
  const [provider, setProvider] = useState<string>(init.provider);
  const [model, setModel] = useState(init.model);
  const [systemPrompt, setSystemPrompt] = useState(init.systemPrompt);
  const [selectedTools, setSelectedTools] = useState<string[]>(init.tools);
  const [thinkingLevel, setThinkingLevel] = useState<"off" | "minimal" | "low" | "medium" | "high">(
    init.thinkingLevel ?? "medium",
  );

  useEffect(() => {
    if (!open) return;
    setName(init.name);
    setPersona(init.persona);
    setProvider(init.provider);
    setModel(init.model);
    setSystemPrompt(init.systemPrompt);
    setSelectedTools(init.tools);
    setThinkingLevel(init.thinkingLevel ?? "medium");
    setPresetKey("");
  }, [
    open,
    init.name,
    init.persona,
    init.provider,
    init.model,
    init.systemPrompt,
    init.tools,
    init.thinkingLevel,
  ]);

  function applyPreset(preset: Persona) {
    setName(preset.displayName);
    setPersona(preset.key);
    setSystemPrompt(preset.systemPrompt);
    setSelectedTools(preset.tools);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !model.trim()) return;

    if (mode === "edit" && agent) {
      await updateAgent.mutateAsync({
        id: agent.id,
        name: name.trim(),
        provider,
        model: model.trim(),
        persona: persona.trim(),
        systemPrompt,
        tools: selectedTools,
        thinkingLevel,
      });
    } else if (mode === "create" && projectId) {
      await createProjectAgent.mutateAsync({
        name: name.trim(),
        persona: persona.trim(),
        provider,
        model: model.trim(),
        systemPrompt,
        tools: selectedTools,
        thinkingLevel,
      });
    }
    onOpenChange(false);
  }

  const isPending = mode === "edit" ? updateAgent.isPending : createProjectAgent.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto overflow-x-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {mode === "edit"
              ? (locale === "zh-CN" ? `编辑 Agent：${agent?.name ?? ""}` : `Edit Agent: ${agent?.name ?? ""}`)
              : t("agentTeam.addAgent")}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex min-w-0 flex-col gap-4">
          {mode === "create" && personas.length > 0 && (
            <div className="flex flex-col gap-2">
              <Label>{t("agents.loadPreset")}</Label>
              <Select
                value={presetKey}
                onValueChange={(value) => {
                  setPresetKey(value);
                  const preset = personas.find((p) => p.key === value);
                  if (preset) applyPreset(preset);
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder={t("agents.loadPreset")} />
                </SelectTrigger>
                <SelectContent>
                  {personas.map((preset) => (
                    <SelectItem key={preset.key} value={preset.key}>
                      {preset.displayName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Label>{t("agent.name")}</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus={mode !== "edit"}
            />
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
            thinkingLevel={thinkingLevel}
            onThinkingLevelChange={setThinkingLevel}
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
            <p className="text-xs text-muted-foreground">
              {locale === "zh-CN"
                ? `已选择 ${selectedTools.length} 个工具`
                : `${selectedTools.length} tool${selectedTools.length !== 1 ? "s" : ""} selected`}
            </p>
          </div>
          <Button type="submit" disabled={isPending || !model.trim()}>
            {isPending ? t("agent.saving") : mode === "edit" ? t("agent.save") : t("agentTeam.addAgent")}
          </Button>
        </form>
        {mode === "edit" && projectId && agent && (
          <>
            <hr className="my-2 border-border" />
            <AgentSkillsPanel agentId={agent.id} projectId={projectId} />
            <hr className="my-2 border-border" />
            <AgentMemoryPanel agentId={agent.id} projectId={projectId} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AgentTeamList({
  projectId,
  currentRole,
  pmAgentId,
  onPmChange,
}: {
  projectId: string;
  currentRole: string;
  pmAgentId: string | null;
  onPmChange?: (agentId: string) => void;
}) {
  const { t } = useI18n();
  const { data: assignments = [] } = useProjectAgents(projectId);
  const removeProjectAgent = useRemoveProjectAgent(projectId);
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [creating, setCreating] = useState(false);

  const isAdmin = currentRole === "admin";

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t("agentTeam.title")}</h3>
        <p className="text-sm text-muted-foreground">{t("agentTeam.description")}</p>
      </div>

      <div className="space-y-2 rounded-lg border border-border p-4">
        <Label htmlFor="project-pm-agent">{t("agentTeam.pmLabel")}</Label>
        <Select
          value={pmAgentId ?? undefined}
          onValueChange={(agentId) => onPmChange?.(agentId)}
          disabled={!isAdmin || assignments.length === 0}
        >
          <SelectTrigger id="project-pm-agent">
            <SelectValue placeholder={t("agentTeam.selectPmPlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {assignments.map((assignment) => (
              <SelectItem key={assignment.agentId} value={assignment.agentId}>
                {assignment.agent.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {assignments.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
          {t("agentTeam.noAgents")}
        </div>
      ) : (
        <div className="space-y-3">
          {assignments.map((assignment) => {
            const agent = assignment.agent as Agent;
            const isPm = assignment.agentId === pmAgentId;

            return (
              <div
                key={assignment.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-3"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Bot className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{agent.name}</span>
                      {isPm && (
                        <Badge variant="secondary" className="gap-1">
                          <Crown className="h-3 w-3" />
                          {t("agentTeam.pmBadge")}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatPersona(agent.botConfig?.persona, t("agentTeam.unknownPersona"))} · {agent.botConfig?.model ?? t("agentTeam.noModel")}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {isAdmin && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title={t("agentTeam.editAgent")}
                      onClick={() => setEditingAgent(agent)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  )}
                  {isAdmin && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title={t("agentTeam.removeAgent")}
                      disabled={isPm}
                      onClick={() => removeProjectAgent.mutate(assignment.agentId)}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {isAdmin && (
        <div className="rounded-lg border border-dashed border-border p-4">
          <Button onClick={() => setCreating(true)}>
            <UserPlus className="mr-2 h-4 w-4" />
            {t("agentTeam.addAgent")}
          </Button>
        </div>
      )}
      {editingAgent && (
        <AgentFormDialog
          key={`edit-${editingAgent.id}`}
          agent={editingAgent}
          projectId={projectId}
          mode="edit"
          open={!!editingAgent}
          onOpenChange={(open) => { if (!open) setEditingAgent(null); }}
        />
      )}
      {creating && (
        <AgentFormDialog
          key="create"
          projectId={projectId}
          mode="create"
          open={creating}
          onOpenChange={(open) => { if (!open) setCreating(false); }}
          initial={{
            name: "",
            persona: "",
            provider: "ollama",
            model: "",
            systemPrompt: "",
            tools: [],
            thinkingLevel: "medium",
          }}
        />
      )}
    </div>
  );
}
