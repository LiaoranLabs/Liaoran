import { useState, useEffect } from "react";
import { Sparkles, Plus, Trash2, Pencil, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  useAgentSkills,
  useAgentSkill,
  useUpsertAgentSkill,
  useDeleteAgentSkill,
  type AgentSkillEntry,
} from "@/hooks/use-agent-skills";

interface AgentSkillsPanelProps {
  agentId: string;
  projectId?: string;
}

export function AgentSkillsPanel({ agentId, projectId }: AgentSkillsPanelProps) {
  const [selectedSkill, setSelectedSkill] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editingSkill, setEditingSkill] = useState<AgentSkillEntry | null>(null);

  const { data, isLoading } = useAgentSkills(agentId, projectId);
  const skills = data?.skills ?? [];

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4" />
          <h3 className="text-sm font-medium">Agent Skills</h3>
          <Badge variant="secondary" className="text-xs">
            {skills.length}
          </Badge>
        </div>
        <Button size="xs" variant="outline" onClick={() => setShowCreate(true)}>
          <Plus className="size-3" />
          Add
        </Button>
      </div>

      {isLoading ? (
        <div className="text-sm text-muted-foreground">Loading skills...</div>
      ) : skills.length === 0 ? (
        <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          No skills yet. Create skills to give this agent reusable workflows.
        </div>
      ) : (
        <div className="space-y-1">
          {skills.map((skill) => (
            <SkillRow
              key={skill.filename}
              skill={skill}
              agentId={agentId}
              projectId={projectId}
              onSelect={() => setSelectedSkill(skill.name)}
              onEdit={() => setEditingSkill(skill)}
            />
          ))}
        </div>
      )}

      {selectedSkill && (
        <SkillDetailDialog
          agentId={agentId}
          projectId={projectId}
          name={selectedSkill}
          onClose={() => setSelectedSkill(null)}
        />
      )}

      {showCreate && (
        <SkillFormDialog
          agentId={agentId}
          projectId={projectId}
          onClose={() => setShowCreate(false)}
        />
      )}

      {editingSkill && (
        <SkillFormDialog
          agentId={agentId}
          projectId={projectId}
          existing={editingSkill}
          onClose={() => setEditingSkill(null)}
        />
      )}
    </div>
  );
}

function SkillRow({
  skill,
  agentId,
  projectId,
  onSelect,
  onEdit,
}: {
  skill: AgentSkillEntry;
  agentId: string;
  projectId?: string;
  onSelect: () => void;
  onEdit: () => void;
}) {
  const deleteMutation = useDeleteAgentSkill(agentId, projectId);

  return (
    <div className="group flex min-w-0 items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted/50">
      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
      <button
        className="min-w-0 flex-1 text-left"
        onClick={onSelect}
      >
        <div className="truncate font-medium">{skill.name}</div>
        <div className="truncate text-muted-foreground">{skill.description}</div>
      </button>
      <div className="flex shrink-0 gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        <Button size="icon-xs" variant="ghost" onClick={onEdit}>
          <Pencil className="size-3" />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          onClick={() => {
            if (confirm(`Delete skill "${skill.name}"?`)) {
              deleteMutation.mutate(skill.name);
            }
          }}
        >
          <Trash2 className="size-3" />
        </Button>
      </div>
    </div>
  );
}

function SkillDetailDialog({
  agentId,
  projectId,
  name,
  onClose,
}: {
  agentId: string;
  projectId?: string;
  name: string;
  onClose: () => void;
}) {
  const { data: skill, isLoading } = useAgentSkill(agentId, name, projectId);

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="flex max-h-[90vh] max-w-[calc(100%-1rem)] flex-col overflow-hidden p-4 sm:max-w-3xl sm:p-6 lg:max-w-4xl">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>{skill?.name ?? name}</DialogTitle>
        </DialogHeader>
        {isLoading ? (
          <div className="text-sm text-muted-foreground">Loading...</div>
        ) : skill ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden">
            <div className="space-y-3 shrink-0">
              <div className="break-words text-xs text-muted-foreground">
                {skill.description}
              </div>
              {skill.whenToUse && (
                <div className="break-words text-xs text-muted-foreground">
                  <span className="font-medium">When to use:</span> {skill.whenToUse}
                </div>
              )}
              {skill.companionFiles.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {skill.companionFiles.map((f) => (
                    <Badge key={f} variant="secondary" className="max-w-full break-all text-xs">
                      {f}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden rounded-md border bg-muted/30 p-3 sm:p-4">
              <MarkdownViewer
                content={skill.content}
                className="break-words text-sm"
              />
            </div>
          </div>
        ) : (
          <div className="text-sm text-muted-foreground">Skill not found.</div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SkillFormDialog({
  agentId,
  projectId,
  existing,
  onClose,
}: {
  agentId: string;
  projectId?: string;
  existing?: AgentSkillEntry;
  onClose: () => void;
}) {
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [whenToUse, setWhenToUse] = useState(existing?.whenToUse ?? "");
  const [content, setContent] = useState("");

  const upsertMutation = useUpsertAgentSkill(agentId, projectId);

  // If editing, load full content
  const { data: fullSkill } = useAgentSkill(
    agentId,
    existing?.name ?? "",
    projectId
  );

  const [contentLoaded, setContentLoaded] = useState(!existing);

  useEffect(() => {
    if (fullSkill && !contentLoaded) {
      setContent(fullSkill.content);
      setContentLoaded(true);
    }
  }, [fullSkill, contentLoaded]);

  const handleSubmit = () => {
    const data = { name, description, whenToUse: whenToUse || undefined, content };
    upsertMutation.mutate(data, { onSuccess: onClose });
  };

  const isPending = upsertMutation.isPending;

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {existing ? "Edit Skill" : "Add Skill"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            placeholder="Skill name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            placeholder="Short description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <Input
            placeholder="When to use (optional)"
            value={whenToUse}
            onChange={(e) => setWhenToUse(e.target.value)}
          />
          <Textarea
            placeholder="Skill content (markdown)"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={10}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={!name || !description || !content || isPending}
          >
            {isPending ? "Saving..." : existing ? "Update" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
