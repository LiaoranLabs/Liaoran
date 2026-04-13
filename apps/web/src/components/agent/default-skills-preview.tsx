import { FileText, Sparkles } from "lucide-react";
import { Label } from "@/components/ui/label";
import { useDefaultSkills } from "@/hooks/use-agents";

export function DefaultSkillsPreview() {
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
