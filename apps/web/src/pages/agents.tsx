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
  usePersonas,
  useAvailableTools,
  useDefaultSkills,
} from "@/hooks/use-agents";
import { ProviderModelSelector } from "@/components/agent/provider-model-selector";
import { ToolMultiSelect } from "@/components/agent/tool-multi-select";
import { TemplateSkillsPanel } from "@/components/agent/template-skills-panel";
import { Bot, Cpu, FileText, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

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

  return (
    <div className="flex flex-col gap-2">
      <ToolMultiSelect
        selectedTools={selected}
        onChange={onChange}
        availableTools={tools}
        label="Tools"
      />
      <p className="text-xs text-muted-foreground">
        {selected.length} tool{selected.length !== 1 ? "s" : ""} selected
      </p>
    </div>
  );
}

function DefaultSkillsPreview() {
  const { data: defaultSkillsData } = useDefaultSkills();
  const defaultSkills = defaultSkillsData?.skills ?? [];

  if (defaultSkills.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 text-muted-foreground" />
        <Label className="text-sm text-muted-foreground">
          Default Skills ({defaultSkills.length})
        </Label>
      </div>
      <div className="space-y-1">
        {defaultSkills.map((skill) => (
          <div
            key={skill.name}
            className="flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm"
          >
            <FileText className="size-3.5 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <span className="font-medium">{skill.name}</span>
              {skill.description && (
                <span className="ml-2 text-muted-foreground">{skill.description}</span>
              )}
            </div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        These skills are automatically installed for all agents.
      </p>
    </div>
  );
}

/**
 * Unified create/edit dialog for agent templates.
 * Pass `template` to edit, omit to create.
 */
function TemplateFormDialog({
  template,
  open,
  onOpenChange,
}: {
  template?: AgentTemplate;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const isEdit = !!template;
  const createTemplate = useCreateAgentTemplate();
  const updateTemplate = useUpdateAgentTemplate();
  const { data: personas } = usePersonas();
  const { data: availableTools = [] } = useAvailableTools();

  const [name, setName] = useState(template?.name ?? "");
  const [persona, setPersona] = useState(template?.persona ?? "");
  const [provider, setProvider] = useState(template?.provider ?? "");
  const [model, setModel] = useState(template?.model ?? "");
  const [systemPrompt, setSystemPrompt] = useState(template?.systemPrompt ?? "");
  const [tools, setTools] = useState<string[]>(template?.tools ?? []);
  const [toolsInitialized, setToolsInitialized] = useState(isEdit);

  // For create mode: default to all tools
  useEffect(() => {
    if (!toolsInitialized && availableTools.length > 0 && !isEdit) {
      setTools(availableTools.map((t) => t.name));
      setToolsInitialized(true);
    }
  }, [availableTools, toolsInitialized, isEdit]);

  // Sync state when template changes (edit mode)
  useEffect(() => {
    if (template) {
      setName(template.name);
      setPersona(template.persona);
      setProvider(template.provider ?? "");
      setModel(template.model);
      setSystemPrompt(template.systemPrompt ?? "");
      setTools(template.tools ?? []);
    }
  }, [template]);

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
    setTools(availableTools.map((t) => t.name));
    setToolsInitialized(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !persona || !model.trim()) return;

    if (isEdit) {
      await updateTemplate.mutateAsync({
        id: template.id,
        name: name.trim(),
        persona,
        provider,
        model: model.trim(),
        systemPrompt: systemPrompt.trim(),
        tools,
      });
    } else {
      await createTemplate.mutateAsync({
        name: name.trim(),
        persona,
        provider,
        model: model.trim(),
        systemPrompt: systemPrompt.trim() || undefined,
        tools: tools.length > 0 ? tools : undefined,
      });
      resetForm();
    }
    onOpenChange(false);
  }

  const isPending = isEdit ? updateTemplate.isPending : createTemplate.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Template" : "Create Template"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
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

          <ProviderModelSelector
            provider={provider}
            onProviderChange={(p) => { setProvider(p); setModel(""); }}
            model={model}
            onModelChange={setModel}
          />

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

          <Button type="submit" disabled={isPending || !model.trim()}>
            {isPending ? "Saving..." : "Save"}
          </Button>
        </form>

        <hr className="my-2 border-border" />
        {isEdit ? (
          <TemplateSkillsPanel templateId={template.id} />
        ) : (
          <DefaultSkillsPreview />
        )}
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
      <TemplateFormDialog template={template} open={editOpen} onOpenChange={setEditOpen} />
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

      <TemplateFormDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}
