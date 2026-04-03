import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  type Agent,
  useAgents,
  useCreateAgent,
  useDeleteAgent,
  useOllamaModels,
  usePersonas,
  useUpdateAgent,
  useAvailableTools,
} from "@/hooks/use-agents";
import { Bot, Cpu, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

function AgentsLoading() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 3 }).map((_, i) => (
        <Card key={i}>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Skeleton className="h-5 w-5 rounded" />
              <Skeleton className="h-5 w-32" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              <Skeleton className="h-5 w-24 rounded-full" />
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function formatPersona(persona: string) {
  return persona
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function ToolSelector({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (tools: string[]) => void;
}) {
  const { data: tools = [] } = useAvailableTools();

  function toggle(name: string) {
    if (selected.includes(name)) {
      onChange(selected.filter((t) => t !== name));
    } else {
      onChange([...selected, name]);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Label>Tools</Label>
      <div className="max-h-48 overflow-y-auto rounded-md border border-input p-2">
        <div className="grid grid-cols-2 gap-1">
          {tools.map((tool) => (
            <label
              key={tool.name}
              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-accent"
            >
              <input
                type="checkbox"
                checked={selected.includes(tool.name)}
                onChange={() => toggle(tool.name)}
                className="h-3.5 w-3.5 rounded border-input"
              />
              <span className="truncate" title={tool.description}>
                {tool.name}
              </span>
              {tool.isReadOnly && (
                <span className="shrink-0 text-[10px] text-muted-foreground">R</span>
              )}
            </label>
          ))}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {selected.length} tool{selected.length !== 1 ? "s" : ""} selected
      </p>
    </div>
  );
}

function CreateAgentDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const createAgent = useCreateAgent();
  const { data: personas } = usePersonas();
  const { data: ollamaModels, isError: modelsError } = useOllamaModels();

  const [name, setName] = useState("");
  const [persona, setPersona] = useState("");
  const [provider] = useState("ollama");
  const [model, setModel] = useState("");
  const [tools, setTools] = useState<string[]>([]);

  // Auto-populate tools when persona changes
  function handlePersonaChange(p: string) {
    setPersona(p);
    const pt = personas?.[p];
    if (pt?.tools) setTools(pt.tools);
  }

  function resetForm() {
    setName("");
    setPersona("");
    setModel("");
    setTools([]);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !persona || !model.trim()) return;
    await createAgent.mutateAsync({
      name: name.trim(),
      persona,
      provider,
      model: model.trim(),
      tools: tools.length > 0 ? tools : undefined,
    });
    resetForm();
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create Agent</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleCreate} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="agent-name">Name</Label>
            <Input
              id="agent-name"
              placeholder="My AI Agent"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              required
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="agent-persona">Persona</Label>
            <Select value={persona} onValueChange={handlePersonaChange}>
              <SelectTrigger id="agent-persona">
                <SelectValue placeholder="Select a persona" />
              </SelectTrigger>
              <SelectContent>
                {personas &&
                  Object.keys(personas).map((key) => (
                    <SelectItem key={key} value={key}>
                      {formatPersona(key)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="agent-provider">Provider</Label>
            <Select value={provider} disabled>
              <SelectTrigger id="agent-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ollama">Ollama</SelectItem>
                <SelectItem value="claude">Claude</SelectItem>
                <SelectItem value="openai">OpenAI</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="agent-model">Model</Label>
            {modelsError || !ollamaModels ? (
              <Input
                id="agent-model"
                placeholder="e.g., qwen2.5-coder:7b"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                required
              />
            ) : (
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger id="agent-model">
                  <SelectValue placeholder="Select a model" />
                </SelectTrigger>
                <SelectContent>
                  {ollamaModels.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <ToolSelector selected={tools} onChange={setTools} />

          <Button type="submit" disabled={createAgent.isPending}>
            Create
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditAgentDialog({
  agent,
  open,
  onOpenChange,
}: {
  agent: Agent;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const updateAgent = useUpdateAgent();
  const { data: ollamaModels, isError: modelsError } = useOllamaModels();

  const [name, setName] = useState(agent.name);
  const [model, setModel] = useState(agent.botConfig?.model ?? "");
  const [tools, setTools] = useState<string[]>(agent.botConfig?.tools ?? []);

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !model.trim()) return;
    await updateAgent.mutateAsync({
      id: agent.id,
      name: name.trim(),
      model: model.trim(),
      tools,
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Agent</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleUpdate} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-agent-name">Name</Label>
            <Input
              id="edit-agent-name"
              placeholder="My AI Agent"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              required
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-agent-persona">Persona</Label>
            <Input
              id="edit-agent-persona"
              value={
                agent.botConfig?.persona
                  ? formatPersona(agent.botConfig.persona)
                  : ""
              }
              disabled
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-agent-provider">Provider</Label>
            <Input
              id="edit-agent-provider"
              value={agent.botConfig?.provider ?? ""}
              disabled
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-agent-model">Model</Label>
            {modelsError || !ollamaModels ? (
              <Input
                id="edit-agent-model"
                placeholder="e.g., qwen2.5-coder:7b"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                required
              />
            ) : (
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger id="edit-agent-model">
                  <SelectValue placeholder="Select a model" />
                </SelectTrigger>
                <SelectContent>
                  {ollamaModels.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <ToolSelector selected={tools} onChange={setTools} />

          <Button type="submit" disabled={updateAgent.isPending}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AgentCard({ agent }: { agent: Agent }) {
  const deleteAgent = useDeleteAgent();
  const [editOpen, setEditOpen] = useState(false);

  async function handleDelete() {
    if (!confirm(`Delete agent "${agent.name}"? This cannot be undone.`))
      return;
    await deleteAgent.mutateAsync(agent.id);
  }

  return (
    <>
      <Card className="group transition-all duration-150 hover:border-primary/30 hover:shadow-md hover:shadow-primary/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-primary/70" />
            {agent.name}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-3 flex flex-wrap gap-2">
            {agent.botConfig?.persona && (
              <Badge variant="secondary">
                {formatPersona(agent.botConfig.persona)}
              </Badge>
            )}
            {agent.botConfig?.model && (
              <Badge variant="outline">
                <Cpu className="mr-1 h-3 w-3" />
                {agent.botConfig.model}
              </Badge>
            )}
            {agent.botConfig?.provider && (
              <Badge variant="outline">{agent.botConfig.provider}</Badge>
            )}
          </div>
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditOpen(true)}
            >
              <Pencil className="mr-1 h-3.5 w-3.5" />
              Edit
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={handleDelete}
              disabled={deleteAgent.isPending}
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" />
              Delete
            </Button>
          </div>
        </CardContent>
      </Card>
      <EditAgentDialog agent={agent} open={editOpen} onOpenChange={setEditOpen} />
    </>
  );
}

export default function AgentsPage() {
  const { data: agents, isLoading } = useAgents();
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <div className="p-6">
      <div className="mb-6 flex items-center justify-between">
        <h2 className="text-2xl font-bold">AI Agents</h2>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="mr-2 h-4 w-4" />
          New Agent
        </Button>
      </div>

      {isLoading ? (
        <AgentsLoading />
      ) : agents?.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-12">
          <Bot className="mb-4 h-10 w-10 text-muted-foreground" />
          <p className="mb-2 text-lg font-medium">No AI agents yet</p>
          <p className="mb-4 text-sm text-muted-foreground">
            Create your first AI agent to get started.
          </p>
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            New Agent
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {agents?.map((agent) => (
            <AgentCard key={agent.id} agent={agent} />
          ))}
        </div>
      )}

      <CreateAgentDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}
