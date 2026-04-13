import { FileText, FolderOpen, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  useTemplateSkills,
  useOpenSkillsDir,
  useRefreshTemplateSkills,
  useDeleteTemplateSkill,
  type TemplateSkillEntry,
} from "@/hooks/use-template-skills";

interface TemplateSkillsPanelProps {
  templateId: string;
  readOnly?: boolean;
}

export function TemplateSkillsPanel({ templateId, readOnly }: TemplateSkillsPanelProps) {
  const { data, isLoading } = useTemplateSkills(templateId);
  const skills = data?.skills ?? [];
  const openDir = useOpenSkillsDir(templateId);
  const refreshSkills = useRefreshTemplateSkills(templateId);

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4" />
        <h3 className="text-sm font-medium">Skills</h3>
        <Badge variant="secondary" className="text-xs">
          {skills.length}
        </Badge>
        {!readOnly && (
          <>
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
          </>
        )}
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
              readOnly={readOnly}
              onOpenDir={() => openDir.mutate()}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function InstalledSkillRow({
  skill,
  templateId,
  readOnly,
  onOpenDir,
}: {
  skill: TemplateSkillEntry;
  templateId: string;
  readOnly?: boolean;
  onOpenDir: () => void;
}) {
  const deleteMutation = useDeleteTemplateSkill(templateId);

  return (
    <div className="group flex min-w-0 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50">
      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 text-left">
        <div className="truncate font-medium">{skill.name}</div>
        <div className="truncate text-muted-foreground">{skill.description}</div>
      </div>
      {!readOnly && (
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
      )}
    </div>
  );
}
