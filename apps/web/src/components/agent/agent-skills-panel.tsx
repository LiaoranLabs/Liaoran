import { useState } from "react";
import { Sparkles, Trash2, FileText, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useAgentSkills,
  useAgentSkill,
  useOpenAgentSkillsDir,
  useDeleteAgentSkill,
  type AgentSkillEntry,
} from "@/hooks/use-agent-skills";

interface AgentSkillsPanelProps {
  agentId: string;
  projectId?: string;
}

export function AgentSkillsPanel({ agentId, projectId }: AgentSkillsPanelProps) {
  const [selectedSkill, setSelectedSkill] = useState<string | null>(null);

  const { data, isLoading } = useAgentSkills(agentId, projectId);
  const skills = data?.skills ?? [];
  const openDir = useOpenAgentSkillsDir(agentId, projectId);

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4" />
        <h3 className="text-sm font-medium">Agent Skills</h3>
        <Badge variant="secondary" className="text-xs">
          {skills.length}
        </Badge>
        <Button
          size="icon-xs"
          variant="ghost"
          title="Open skills directory"
          onClick={() => openDir.mutate()}
        >
          <FolderOpen className="size-3.5" />
        </Button>
      </div>

      {isLoading ? (
        <div className="text-sm text-muted-foreground">Loading skills...</div>
      ) : skills.length === 0 ? (
        <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          No skills yet.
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
    </div>
  );
}

function SkillRow({
  skill,
  agentId,
  projectId,
  onSelect,
}: {
  skill: AgentSkillEntry;
  agentId: string;
  projectId?: string;
  onSelect: () => void;
}) {
  const deleteMutation = useDeleteAgentSkill(agentId, projectId);

  return (
    <div className="group flex min-w-0 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50">
      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
      <button
        className="min-w-0 flex-1 text-left"
        onClick={onSelect}
      >
        <div className="truncate font-medium">{skill.name}</div>
        <div className="truncate text-muted-foreground">{skill.description}</div>
      </button>
      <Button
        size="icon-xs"
        variant="ghost"
        className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
        onClick={() => {
          if (confirm(`Delete skill "${skill.name}"?`)) {
            deleteMutation.mutate(skill.name);
          }
        }}
      >
        <Trash2 className="size-3" />
      </Button>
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
