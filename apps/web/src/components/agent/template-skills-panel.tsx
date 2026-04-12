import { useState } from "react";
import { Download, FileText, Loader2, Search, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import {
  useTemplateSkills,
  useTemplateSkill,
  useBrowseSkills,
  useInstallSkill,
  useDeleteTemplateSkill,
  type TemplateSkillEntry,
} from "@/hooks/use-template-skills";

interface TemplateSkillsPanelProps {
  templateId: string;
}

export function TemplateSkillsPanel({ templateId }: TemplateSkillsPanelProps) {
  const { data, isLoading } = useTemplateSkills(templateId);
  const skills = data?.skills ?? [];
  const [selectedSkill, setSelectedSkill] = useState<string | null>(null);

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4" />
        <h3 className="text-sm font-medium">Skills</h3>
        <Badge variant="secondary" className="text-xs">
          {skills.length}
        </Badge>
      </div>

      {isLoading ? (
        <div className="text-sm text-muted-foreground">Loading skills...</div>
      ) : skills.length === 0 ? (
        <div className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
          No skills installed. Browse a repo below to add skills.
        </div>
      ) : (
        <div className="space-y-1">
          {skills.map((skill) => (
            <InstalledSkillRow
              key={skill.filename}
              skill={skill}
              templateId={templateId}
              onSelect={() => setSelectedSkill(skill.name)}
            />
          ))}
        </div>
      )}

      <BrowseSection templateId={templateId} />

      {selectedSkill && (
        <SkillContentDialog
          templateId={templateId}
          name={selectedSkill}
          onClose={() => setSelectedSkill(null)}
        />
      )}
    </div>
  );
}

function InstalledSkillRow({
  skill,
  templateId,
  onSelect,
}: {
  skill: TemplateSkillEntry;
  templateId: string;
  onSelect: () => void;
}) {
  const deleteMutation = useDeleteTemplateSkill(templateId);

  return (
    <div className="group flex min-w-0 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50">
      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
      <button className="min-w-0 flex-1 text-left" onClick={onSelect}>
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

function BrowseSection({ templateId }: { templateId: string }) {
  const [repo, setRepo] = useState("");
  const browse = useBrowseSkills(templateId);
  const install = useInstallSkill(templateId);
  const results = browse.data?.skills ?? [];

  function handleBrowse() {
    if (!repo.trim()) return;
    browse.mutate(repo.trim());
  }

  return (
    <div className="space-y-2 rounded-md border border-dashed border-border p-3">
      <p className="text-xs font-medium text-muted-foreground">Browse skills from repo</p>
      <div className="flex gap-2">
        <Input
          placeholder="e.g. anthropics/skills"
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") handleBrowse(); }}
          className="h-8 text-sm"
        />
        <Button
          size="sm"
          variant="outline"
          onClick={handleBrowse}
          disabled={browse.isPending || !repo.trim()}
          className="shrink-0"
        >
          {browse.isPending ? <Loader2 className="size-3 animate-spin" /> : <Search className="size-3" />}
          Browse
        </Button>
      </div>

      {browse.isError && (
        <p className="text-xs text-destructive">
          {browse.error instanceof Error ? browse.error.message : "Failed to browse repo"}
        </p>
      )}

      {results.length > 0 && (
        <div className="max-h-48 space-y-1 overflow-y-auto">
          {results.map((skill) => (
            <div
              key={skill.name}
              className="flex items-center justify-between gap-2 rounded-md bg-muted/30 px-2.5 py-1.5 text-sm"
            >
              <div className="min-w-0">
                <div className="truncate font-medium">{skill.name}</div>
                {skill.description && (
                  <div className="truncate text-xs text-muted-foreground">{skill.description}</div>
                )}
              </div>
              <Button
                size="xs"
                variant="outline"
                className="shrink-0"
                onClick={() => install.mutate({ repo: repo.trim(), skill: skill.name })}
                disabled={install.isPending}
              >
                <Download className="size-3" />
                Install
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SkillContentDialog({
  templateId,
  name,
  onClose,
}: {
  templateId: string;
  name: string;
  onClose: () => void;
}) {
  const { data: skill, isLoading } = useTemplateSkill(templateId, name);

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
            <div className="break-words text-xs text-muted-foreground">
              {skill.description}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden rounded-md border border-border bg-muted/30 p-3 sm:p-4">
              <MarkdownViewer content={skill.content} className="break-words text-sm" />
            </div>
          </div>
        ) : (
          <div className="text-sm text-muted-foreground">Skill not found.</div>
        )}
      </DialogContent>
    </Dialog>
  );
}
