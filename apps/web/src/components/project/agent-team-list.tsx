import { AgentMemoryPanel } from "@/components/agent/agent-memory-panel";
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
import { type Agent, useUpdateAgent, useAvailableTools, useOllamaModels } from "@/hooks/use-agents";
import {
  useAgentTemplates,
  useCreateAgentFromTemplate,
} from "@/hooks/use-agent-templates";
import {
  useAddProjectAgent,
  useProjectAgents,
  useRemoveProjectAgent,
} from "@/hooks/use-project-agents";
import { useChatStore } from "@/stores/chat";
import { Bot, Crown, MessageSquare, Pencil, UserPlus, X } from "lucide-react";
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
  const updateAgent = useUpdateAgent();
  const { data: ollamaModels, isError: modelsError } = useOllamaModels();
  const { data: tools = [] } = useAvailableTools();

  const [name, setName] = useState(agent.name);
  const [model, setModel] = useState(agent.botConfig?.model ?? "");
  const [persona, setPersona] = useState(agent.botConfig?.persona ?? "");
  const [systemPrompt, setSystemPrompt] = useState(agent.botConfig?.systemPrompt ?? "");
  const [selectedTools, setSelectedTools] = useState<string[]>(agent.botConfig?.tools ?? []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await updateAgent.mutateAsync({
      id: agent.id,
      name: name.trim(),
      model: model.trim(),
      persona: persona.trim(),
      systemPrompt,
      tools: selectedTools,
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit Agent: {agent.name}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSave} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Persona</Label>
            <Input value={persona} onChange={(e) => setPersona(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Model</Label>
            {modelsError || !ollamaModels ? (
              <Input value={model} onChange={(e) => setModel(e.target.value)} required />
            ) : (
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger><SelectValue placeholder="Select model" /></SelectTrigger>
                <SelectContent>
                  {ollamaModels.map((m) => (
                    <SelectItem key={m} value={m}>{m}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <Label>System Prompt</Label>
            <Textarea value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} rows={6} />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Tools</Label>
            <div className="max-h-48 overflow-y-auto rounded-md border border-input p-2">
              <div className="grid grid-cols-2 gap-1">
                {tools.map((tool) => (
                  <label key={tool.name} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-accent">
                    <input
                      type="checkbox"
                      checked={selectedTools.includes(tool.name)}
                      onChange={() => {
                        setSelectedTools((prev) =>
                          prev.includes(tool.name)
                            ? prev.filter((t) => t !== tool.name)
                            : [...prev, tool.name]
                        );
                      }}
                      className="h-3.5 w-3.5 rounded border-input"
                    />
                    <span className="truncate" title={tool.description}>{tool.name}</span>
                  </label>
                ))}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">{selectedTools.length} tools selected</p>
          </div>
          <Button type="submit" disabled={updateAgent.isPending}>Save</Button>
        </form>
        <hr className="my-2 border-border" />
        <AgentMemoryPanel agentId={agent.id} projectId={projectId} />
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
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => useChatStore.getState().openChat(projectId, assignment.agentId, agent.name)}
                  >
                    <MessageSquare className="h-4 w-4" />
                  </Button>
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
    </div>
  );
}
