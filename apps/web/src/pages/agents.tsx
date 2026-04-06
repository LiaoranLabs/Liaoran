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
import { Textarea } from "@/components/ui/textarea";
import {
  type AgentTemplate,
  useAgentTemplates,
  useCreateAgentTemplate,
  useUpdateAgentTemplate,
  useDeleteAgentTemplate,
} from "@/hooks/use-agent-templates";
import {
  useOllamaModels,
  usePersonas,
  useAvailableTools,
} from "@/hooks/use-agents";
import { Bot, Cpu, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

function TemplatesLoading() {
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

function CreateTemplateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const createTemplate = useCreateAgentTemplate();
  const { data: personas } = usePersonas();
  const { data: ollamaModels, isError: modelsError } = useOllamaModels();

  const [name, setName] = useState("");
  const [persona, setPersona] = useState("");
  const [provider, setProvider] = useState("ollama");
  const [model, setModel] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [tools, setTools] = useState<string[]>([]);

  function handlePersonaChange(p: string) {
    setPersona(p);
    const pt = personas?.[p];
    if (pt?.tools) setTools(pt.tools);
    if (pt?.systemPrompt) setSystemPrompt(pt.systemPrompt);
  }

  function resetForm() {
    setName("");
    setPersona("");
    setModel("");
    setSystemPrompt("");
    setTools([]);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !persona || !model.trim()) return;
    await createTemplate.mutateAsync({
      name: name.trim(),
      persona,
      provider,
      model: model.trim(),
      systemPrompt: systemPrompt.trim() || undefined,
      tools: tools.length > 0 ? tools : undefined,
    });
    resetForm();
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create Template</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleCreate} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="template-name">Name</Label>
            <Input
              id="template-name"
              placeholder="My Agent Template"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              required
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="template-persona">Persona</Label>
            <Input
              id="template-persona"
              placeholder="e.g., full-stack-developer"
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
              required
            />
            {personas && (
              <div className="flex flex-wrap gap-1">
                {Object.keys(personas).map((key) => (
                  <Button
                    key={key}
                    type="button"
                    variant={persona === key ? "secondary" : "outline"}
                    size="xs"
                    onClick={() => handlePersonaChange(key)}
                  >
                    {formatPersona(key)}
                  </Button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="template-provider">Provider</Label>
            <Select value={provider} onValueChange={setProvider}>
              <SelectTrigger id="template-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ollama">Ollama</SelectItem>
                <SelectItem value="claude">Claude (Anthropic)</SelectItem>
                <SelectItem value="openai">OpenAI</SelectItem>
                <SelectItem value="openrouter">OpenRouter</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="template-model">Model</Label>
            {modelsError || !ollamaModels ? (
              <Input
                id="template-model"
                placeholder="e.g., qwen2.5-coder:7b"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                required
              />
            ) : (
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger id="template-model">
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

          <div className="flex flex-col gap-2">
            <Label htmlFor="template-system-prompt">System Prompt</Label>
            <Textarea
              id="template-system-prompt"
              placeholder="Instructions for the agent..."
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              rows={6}
            />
          </div>

          <ToolSelector selected={tools} onChange={setTools} />

          <Button type="submit" disabled={createTemplate.isPending}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditTemplateDialog({
  template,
  open,
  onOpenChange,
}: {
  template: AgentTemplate;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const updateTemplate = useUpdateAgentTemplate();
  const { data: personas } = usePersonas();
  const { data: ollamaModels, isError: modelsError } = useOllamaModels();

  const [name, setName] = useState(template.name);
  const [persona, setPersona] = useState(template.persona);
  const [provider, setProvider] = useState(template.provider ?? "ollama");
  const [model, setModel] = useState(template.model);
  const [systemPrompt, setSystemPrompt] = useState(template.systemPrompt ?? "");
  const [tools, setTools] = useState<string[]>(template.tools ?? []);

  function handlePersonaChange(p: string) {
    setPersona(p);
    const pt = personas?.[p];
    if (pt?.tools) setTools(pt.tools);
    if (pt?.systemPrompt) setSystemPrompt(pt.systemPrompt);
  }

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !model.trim()) return;
    await updateTemplate.mutateAsync({
      id: template.id,
      name: name.trim(),
      persona,
      provider,
      model: model.trim(),
      systemPrompt: systemPrompt.trim(),
      tools,
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit Template</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleUpdate} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-template-name">Name</Label>
            <Input
              id="edit-template-name"
              placeholder="My Agent Template"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              required
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-template-persona">Persona</Label>
            <Input
              id="edit-template-persona"
              placeholder="e.g., full-stack-developer"
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
              required
            />
            {personas && (
              <div className="flex flex-wrap gap-1">
                {Object.keys(personas).map((key) => (
                  <Button
                    key={key}
                    type="button"
                    variant={persona === key ? "secondary" : "outline"}
                    size="xs"
                    onClick={() => handlePersonaChange(key)}
                  >
                    {formatPersona(key)}
                  </Button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-template-provider">Provider</Label>
            <Select value={provider} onValueChange={setProvider}>
              <SelectTrigger id="edit-template-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ollama">Ollama</SelectItem>
                <SelectItem value="claude">Claude (Anthropic)</SelectItem>
                <SelectItem value="openai">OpenAI</SelectItem>
                <SelectItem value="openrouter">OpenRouter</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-template-model">Model</Label>
            {modelsError || !ollamaModels ? (
              <Input
                id="edit-template-model"
                placeholder="e.g., qwen2.5-coder:7b"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                required
              />
            ) : (
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger id="edit-template-model">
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

          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-template-system-prompt">System Prompt</Label>
            <Textarea
              id="edit-template-system-prompt"
              placeholder="Instructions for the agent..."
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              rows={6}
            />
          </div>

          <ToolSelector selected={tools} onChange={setTools} />

          <Button type="submit" disabled={updateTemplate.isPending}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TemplateCard({ template }: { template: AgentTemplate }) {
  const deleteTemplate = useDeleteAgentTemplate();
  const [editOpen, setEditOpen] = useState(false);

  async function handleDelete() {
    if (!confirm(`Delete template "${template.name}"? This cannot be undone.`))
      return;
    await deleteTemplate.mutateAsync(template.id);
  }

  return (
    <>
      <Card className="group transition-all duration-150 hover:border-primary/30 hover:shadow-md hover:shadow-primary/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-primary/70" />
            {template.name}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-3 flex flex-wrap gap-2">
            {template.persona && (
              <Badge variant="secondary">
                {formatPersona(template.persona)}
              </Badge>
            )}
            {template.model && (
              <Badge variant="outline">
                <Cpu className="mr-1 h-3 w-3" />
                {template.model}
              </Badge>
            )}
            {template.provider && (
              <Badge variant="outline">{template.provider}</Badge>
            )}
            {template.tools?.length > 0 && (
              <Badge variant="outline">
                {template.tools.length} tool{template.tools.length !== 1 ? "s" : ""}
              </Badge>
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
              disabled={deleteTemplate.isPending}
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" />
              Delete
            </Button>
          </div>
        </CardContent>
      </Card>
      <EditTemplateDialog template={template} open={editOpen} onOpenChange={setEditOpen} />
    </>
  );
}

export default function AgentsPage() {
  const { data: templates, isLoading } = useAgentTemplates();
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <div className="p-6">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">Agent Templates</h2>
          <p className="text-sm text-muted-foreground">
            Reusable agent blueprints. Create agents from templates in project settings.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="mr-2 h-4 w-4" />
          New Template
        </Button>
      </div>

      {isLoading ? (
        <TemplatesLoading />
      ) : templates?.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-12">
          <Bot className="mb-4 h-10 w-10 text-muted-foreground" />
          <p className="mb-2 text-lg font-medium">No agent templates yet</p>
          <p className="mb-4 text-sm text-muted-foreground">
            Create your first template to get started.
          </p>
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            New Template
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {templates?.map((template) => (
            <TemplateCard key={template.id} template={template} />
          ))}
        </div>
      )}

      <CreateTemplateDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}
