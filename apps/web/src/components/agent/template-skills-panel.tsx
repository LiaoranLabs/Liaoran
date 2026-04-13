import { useState } from "react";
import { Copy, FileText, FolderOpen, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useTemplateSkills,
  useOpenSkillsDir,
  useRefreshTemplateSkills,
  useCopySkillFromTemplate,
  useDeleteTemplateSkill,
  type TemplateSkillEntry,
} from "@/hooks/use-template-skills";
import { useAgentTemplates } from "@/hooks/use-agent-templates";

interface TemplateSkillsPanelProps {
  templateId: string;
}

export function TemplateSkillsPanel({ templateId }: TemplateSkillsPanelProps) {
  const { data, isLoading } = useTemplateSkills(templateId);
  const skills = data?.skills ?? [];
  const openDir = useOpenSkillsDir(templateId);
  const refreshSkills = useRefreshTemplateSkills(templateId);
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4" />
        <h3 className="text-sm font-medium">Skills</h3>
        <Badge variant="secondary" className="text-xs">
          {skills.length}
        </Badge>
        <Button
          size="icon-xs"
          variant="ghost"
          title="Copy skill from another template"
          onClick={() => setCopyDialogOpen(true)}
        >
          <Copy className="size-3.5" />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          title="Refresh skills"
          disabled={refreshSkills.isPending}
          onClick={() => refreshSkills.mutate()}
        >
          <RefreshCw className={`size-3.5 ${refreshSkills.isPending ? "animate-spin" : ""}`} />
        </Button>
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
        <div className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
          No skills installed.
        </div>
      ) : (
        <div className="space-y-1">
          {skills.map((skill) => (
            <InstalledSkillRow
              key={skill.filename}
              skill={skill}
              templateId={templateId}
              onOpenDir={() => openDir.mutate()}
            />
          ))}
        </div>
      )}

      {copyDialogOpen && (
        <CopySkillDialog
          templateId={templateId}
          existingSkills={skills.map((s) => s.name)}
          onClose={() => setCopyDialogOpen(false)}
        />
      )}
    </div>
  );
}

function InstalledSkillRow({
  skill,
  templateId,
  onOpenDir,
}: {
  skill: TemplateSkillEntry;
  templateId: string;
  onOpenDir: () => void;
}) {
  const deleteMutation = useDeleteTemplateSkill(templateId);

  return (
    <div className="group flex min-w-0 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50">
      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
      <button className="min-w-0 flex-1 text-left" onClick={onOpenDir}>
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

function CopySkillDialog({
  templateId,
  existingSkills,
  onClose,
}: {
  templateId: string;
  existingSkills: string[];
  onClose: () => void;
}) {
  const { data: templates = [] } = useAgentTemplates();
  const [selectedTemplate, setSelectedTemplate] = useState<string>("");
  const { data: sourceSkillsData } = useTemplateSkills(selectedTemplate);
  const sourceSkills = sourceSkillsData?.skills ?? [];
  const copySkill = useCopySkillFromTemplate(templateId);

  const existingSet = new Set(existingSkills);
  const otherTemplates = templates.filter((t) => t.id !== templateId);

  async function handleCopy(skillName: string) {
    await copySkill.mutateAsync({
      sourceTemplateId: selectedTemplate,
      skillName,
    });
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Copy Skill from Template</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {otherTemplates.length === 0 ? (
            <p className="text-sm text-muted-foreground">No other templates available.</p>
          ) : (
            <>
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">Select a template to copy skills from:</p>
                <div className="space-y-1">
                  {otherTemplates.map((t) => (
                    <button
                      key={t.id}
                      className={`w-full rounded-md border px-3 py-2 text-left text-sm hover:bg-muted/50 ${
                        selectedTemplate === t.id ? "border-primary bg-muted/50" : "border-border"
                      }`}
                      onClick={() => setSelectedTemplate(t.id)}
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
              </div>

              {selectedTemplate && sourceSkills.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">Click a skill to copy it:</p>
                  <div className="space-y-1">
                    {sourceSkills.map((skill) => {
                      const alreadyExists = existingSet.has(skill.name);
                      return (
                        <div
                          key={skill.name}
                          className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
                        >
                          <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{skill.name}</div>
                            {skill.description && (
                              <div className="truncate text-muted-foreground">{skill.description}</div>
                            )}
                          </div>
                          <Button
                            size="xs"
                            variant={alreadyExists ? "ghost" : "outline"}
                            disabled={alreadyExists || copySkill.isPending}
                            onClick={() => handleCopy(skill.name)}
                          >
                            {alreadyExists ? "Exists" : "Copy"}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {selectedTemplate && sourceSkills.length === 0 && (
                <p className="text-sm text-muted-foreground">No skills in this template.</p>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
