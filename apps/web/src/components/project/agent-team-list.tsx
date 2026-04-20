import { AgentMemoryPanel } from "@/components/agent/agent-memory-panel";
import { AgentSkillsPanel } from "@/components/agent/agent-skills-panel";
import { TemplateSkillsPanel } from "@/components/agent/template-skills-panel";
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
import {
  type AgentTemplate,
  useAgentTemplates,
  useCreateAgentTemplate,
  useCreateAgentFromTemplate,
} from "@/hooks/use-agent-templates";
import {
  useProjectAgents,
  useRemoveProjectAgent,
} from "@/hooks/use-project-agents";
import { Bot, Crown, Copy, Pencil, UserPlus, X } from "lucide-react";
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
 * Unified agent dialog — handles "Edit Agent", "Save as Template",
 * and "Create from Template" modes.
 */
export function AgentFormDialog({
  agent,
  templateId,
  projectId,
  mode,
  open,
  onOpenChange,
  initial,
}: {
  agent?: Agent;
  templateId?: string;
  projectId?: string;
  mode: "edit" | "save-as-template" | "create-from-template";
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
  const createTemplate = useCreateAgentTemplate();
  const createFromTemplate = useCreateAgentFromTemplate(projectId ?? "");
  const { data: tools = [] } = useAvailableTools();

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
    } else if (mode === "save-as-template") {
      await createTemplate.mutateAsync({
        name: name.trim(),
        persona: persona.trim(),
        provider,
        model: model.trim(),
        systemPrompt,
        tools: selectedTools,
      });
    } else if (mode === "create-from-template" && templateId) {
      await createFromTemplate.mutateAsync({
        templateId,
        name: name.trim(),
        persona: persona.trim(),
        provider,
        model: model.trim(),
        systemPrompt,
        tools: selectedTools,
      });
    }
    onOpenChange(false);
  }

  const isPending =
    mode === "edit" ? updateAgent.isPending :
    mode === "create-from-template" ? createFromTemplate.isPending :
    createTemplate.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto overflow-x-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {mode === "edit"
              ? (locale === "zh-CN" ? `编辑 Agent：${agent?.name ?? ""}` : `Edit Agent: ${agent?.name ?? ""}`)
              : mode === "create-from-template"
                ? t("agents.createAgentFromTemplate")
                : t("agentTeam.saveAsTemplate")}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label>{mode === "save-as-template" ? t("agents.templateName") : t("agent.name")}</Label>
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
            {isPending ? t("agent.saving") :
             mode === "edit" ? t("agent.save") :
             mode === "create-from-template" ? t("agents.createAgentFromTemplate") :
             t("agents.saveTemplate")}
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
        {mode === "create-from-template" && templateId && (
          <>
            <hr className="my-2 border-border" />
            <TemplateSkillsPanel templateId={templateId} readOnly />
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
  const { data: templates = [] } = useAgentTemplates();
  const removeProjectAgent = useRemoveProjectAgent(projectId);
  const [pendingTemplateId, setPendingTemplateId] = useState("");
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [savingAsTemplate, setSavingAsTemplate] = useState<Agent | null>(null);
  const [creatingFromTemplate, setCreatingFromTemplate] = useState<AgentTemplate | null>(null);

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
                      title={t("agentTeam.saveAsTemplate")}
                      onClick={() => setSavingAsTemplate(agent)}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  )}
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

      {isAdmin && templates.length > 0 && (
        <div className="rounded-lg border border-dashed border-border p-4">
          <div className="mb-3 flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-muted-foreground" />
            <h4 className="text-sm font-medium">{t("agentTeam.addFromTemplate")}</h4>
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_auto]">
            <Select
              value={pendingTemplateId || undefined}
              onValueChange={setPendingTemplateId}
            >
              <SelectTrigger className="h-9">
                <SelectValue placeholder={t("agentTeam.chooseTemplate")} />
              </SelectTrigger>
              <SelectContent>
                {templates.map((template) => (
                  <SelectItem key={template.id} value={template.id}>
                    {template.name} ({template.model})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              className="h-9"
              disabled={!pendingTemplateId}
              onClick={() => {
                const tmpl = templates.find((t) => t.id === pendingTemplateId);
                if (tmpl) {
                  setCreatingFromTemplate(tmpl);
                  setPendingTemplateId("");
                }
              }}
            >
              {t("agentTeam.addFromTemplateAction")}
            </Button>
          </div>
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
      {savingAsTemplate && (
        <AgentFormDialog
          key={`template-${savingAsTemplate.id}`}
          agent={savingAsTemplate}
          mode="save-as-template"
          open={!!savingAsTemplate}
          onOpenChange={(open) => { if (!open) setSavingAsTemplate(null); }}
        />
      )}
      {creatingFromTemplate && (
        <AgentFormDialog
          key={`from-template-${creatingFromTemplate.id}`}
          templateId={creatingFromTemplate.id}
          projectId={projectId}
          mode="create-from-template"
          open={!!creatingFromTemplate}
          onOpenChange={(open) => { if (!open) setCreatingFromTemplate(null); }}
          initial={{
            name: creatingFromTemplate.name,
            persona: creatingFromTemplate.persona,
            provider: creatingFromTemplate.provider,
            model: creatingFromTemplate.model,
            systemPrompt: creatingFromTemplate.systemPrompt,
            tools: creatingFromTemplate.tools,
          }}
        />
      )}
    </div>
  );
}
