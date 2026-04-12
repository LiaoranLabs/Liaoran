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
import {
  useAgentTemplates,
  useCreateAgentTemplate,
  useCreateAgentFromTemplate,
} from "@/hooks/use-agent-templates";
import {
  useAddProjectAgent,
  useProjectAgents,
  useRemoveProjectAgent,
} from "@/hooks/use-project-agents";
import { Bot, Crown, Copy, Pencil, UserPlus, X } from "lucide-react";
import { useState } from "react";

function formatPersona(persona?: string | null) {
  if (!persona) return "Unknown persona";
  return persona
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function EditAgentDialog({
  agent,
  projectId,
  open,
  onOpenChange,
}: {
  agent: Agent;
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const updateAgent = useUpdateAgent(projectId);
  const { data: tools = [] } = useAvailableTools();

  const [name, setName] = useState(agent.name);
  const [provider, setProvider] = useState(agent.botConfig?.provider ?? "ollama");
  const [model, setModel] = useState(agent.botConfig?.model ?? "");
  const [persona, setPersona] = useState(agent.botConfig?.persona ?? "");
  const [systemPrompt, setSystemPrompt] = useState(agent.botConfig?.systemPrompt ?? "");
  const [selectedTools, setSelectedTools] = useState<string[]>(agent.botConfig?.tools ?? []);

  async function handleSave(e: React.FormEvent) {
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
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto overflow-x-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit Agent: {agent.name}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSave} className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Persona</Label>
            <Input value={persona} onChange={(e) => setPersona(e.target.value)} />
          </div>
          <ProviderModelSelector
            provider={provider}
            onProviderChange={(p) => { setProvider(p); setModel(""); }}
            model={model}
            onModelChange={setModel}
          />
          <div className="flex flex-col gap-2">
            <Label>System Prompt</Label>
            <Textarea value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} rows={6} />
          </div>
          <div className="flex flex-col gap-2">
            <ToolMultiSelect
              selectedTools={selectedTools}
              onChange={setSelectedTools}
              availableTools={tools}
              label="Tools"
            />
            <p className="text-xs text-muted-foreground">
              {selectedTools.length} tool{selectedTools.length !== 1 ? "s" : ""} selected
            </p>
          </div>
          <Button type="submit" disabled={updateAgent.isPending || !model.trim()}>Save</Button>
        </form>
        <hr className="my-2 border-border" />
        <AgentSkillsPanel agentId={agent.id} projectId={projectId} />
        <hr className="my-2 border-border" />
        <AgentMemoryPanel agentId={agent.id} projectId={projectId} />
      </DialogContent>
    </Dialog>
  );
}

function SaveAsTemplateDialog({
  agent,
  open,
  onOpenChange,
}: {
  agent: Agent;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const createTemplate = useCreateAgentTemplate();
  const { data: tools = [] } = useAvailableTools();

  const [name, setName] = useState(agent.name);
  const [persona, setPersona] = useState(agent.botConfig?.persona ?? "");
  const [provider, setProvider] = useState(agent.botConfig?.provider ?? "ollama");
  const [model, setModel] = useState(agent.botConfig?.model ?? "");
  const [systemPrompt, setSystemPrompt] = useState(agent.botConfig?.systemPrompt ?? "");
  const [selectedTools, setSelectedTools] = useState<string[]>(agent.botConfig?.tools ?? []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !model.trim()) return;
    await createTemplate.mutateAsync({
      name: name.trim(),
      persona: persona.trim(),
      provider,
      model: model.trim(),
      systemPrompt,
      tools: selectedTools,
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto overflow-x-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Save as Template</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSave} className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label>Template Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Persona</Label>
            <Input value={persona} onChange={(e) => setPersona(e.target.value)} />
          </div>
          <ProviderModelSelector
            provider={provider}
            onProviderChange={(p) => { setProvider(p); setModel(""); }}
            model={model}
            onModelChange={setModel}
          />
          <div className="flex flex-col gap-2">
            <Label>System Prompt</Label>
            <Textarea value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} rows={6} />
          </div>
          <div className="flex flex-col gap-2">
            <ToolMultiSelect
              selectedTools={selectedTools}
              onChange={setSelectedTools}
              availableTools={tools}
              label="Tools"
            />
            <p className="text-xs text-muted-foreground">
              {selectedTools.length} tool{selectedTools.length !== 1 ? "s" : ""} selected
            </p>
          </div>
          <Button type="submit" disabled={createTemplate.isPending || !model.trim()}>
            Save Template
          </Button>
        </form>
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
  const { data: assignments = [] } = useProjectAgents(projectId);
  const { data: templates = [] } = useAgentTemplates();
  const addProjectAgent = useAddProjectAgent(projectId);
  const removeProjectAgent = useRemoveProjectAgent(projectId);
  const createFromTemplate = useCreateAgentFromTemplate(projectId);
  const [pendingTemplateId, setPendingTemplateId] = useState("");
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [savingAsTemplate, setSavingAsTemplate] = useState<Agent | null>(null);

  const isAdmin = currentRole === "admin";

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h3 className="text-sm font-medium">AI Team</h3>
        <p className="text-sm text-muted-foreground">
          Assign a dedicated AI team to this project and pick one agent as the PM.
        </p>
      </div>

      <div className="space-y-2 rounded-lg border border-border p-4">
        <Label htmlFor="project-pm-agent">Project Manager Agent</Label>
        <Select
          value={pmAgentId ?? undefined}
          onValueChange={(agentId) => onPmChange?.(agentId)}
          disabled={!isAdmin || assignments.length === 0}
        >
          <SelectTrigger id="project-pm-agent">
            <SelectValue placeholder="Select the PM agent" />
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
          No AI agents assigned yet.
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
                          PM
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatPersona(agent.botConfig?.persona)} · {agent.botConfig?.model ?? "No model"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {isAdmin && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title="Save as template"
                      onClick={() => setSavingAsTemplate(agent)}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  )}
                  {isAdmin && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setEditingAgent(agent)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  )}
                  {isAdmin && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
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
            <h4 className="text-sm font-medium">Add Agent From Template</h4>
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_auto]">
            <Select
              value={pendingTemplateId || undefined}
              onValueChange={setPendingTemplateId}
            >
              <SelectTrigger className="h-9">
                <SelectValue placeholder="Choose a template" />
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
              disabled={!pendingTemplateId || createFromTemplate.isPending}
              onClick={() => {
                createFromTemplate.mutate(
                  { templateId: pendingTemplateId },
                  {
                    onSuccess: () => {
                      setPendingTemplateId("");
                    },
                  }
                );
              }}
            >
              Add from Template
            </Button>
          </div>
        </div>
      )}
      {editingAgent && (
        <EditAgentDialog
          agent={editingAgent}
          projectId={projectId}
          open={!!editingAgent}
          onOpenChange={(open) => { if (!open) setEditingAgent(null); }}
        />
      )}
      {savingAsTemplate && (
        <SaveAsTemplateDialog
          agent={savingAsTemplate}
          open={!!savingAsTemplate}
          onOpenChange={(open) => { if (!open) setSavingAsTemplate(null); }}
        />
      )}
    </div>
  );
}
