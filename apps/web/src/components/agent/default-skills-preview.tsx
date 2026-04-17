import { FileText, Sparkles } from "lucide-react";
import { Label } from "@/components/ui/label";
import { useDefaultSkills } from "@/hooks/use-agents";
import { useI18n } from "@/lib/i18n";

/**
 * Read-only preview of default skills.
 */
export function DefaultSkillsPreview() {
  const { t } = useI18n();
  const { data: defaultSkillsData } = useDefaultSkills();
  const defaultSkills = defaultSkillsData?.skills ?? [];

  if (defaultSkills.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 text-muted-foreground" />
        <Label className="text-sm text-muted-foreground">
          {t("skills.defaultTitle")} ({defaultSkills.length})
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
        {t("skills.defaultAutoInstalled")}
      </p>
    </div>
  );
}

/**
 * Selectable default skills with checkboxes.
 * Returns selected skill names via onChange.
 */
export function DefaultSkillsSelector({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (names: string[]) => void;
}) {
  const { locale, t } = useI18n();
  const { data: defaultSkillsData } = useDefaultSkills();
  const defaultSkills = defaultSkillsData?.skills ?? [];

  if (defaultSkills.length === 0) return null;

  const selectedSet = new Set(selected);
  const allSelected = defaultSkills.every((s) => selectedSet.has(s.name));

  function toggleAll() {
    if (allSelected) {
      onChange([]);
    } else {
      onChange(defaultSkills.map((s) => s.name));
    }
  }

  function toggle(name: string) {
    if (selectedSet.has(name)) {
      onChange(selected.filter((n) => n !== name));
    } else {
      onChange([...selected, name]);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 text-muted-foreground" />
        <Label className="text-sm">
          {t("skills.defaultTitle")}
        </Label>
        <button
          type="button"
          className="text-xs text-muted-foreground hover:text-foreground"
          onClick={toggleAll}
        >
          {allSelected ? t("skills.deselectAll") : t("skills.selectAll")}
        </button>
      </div>
      <div className="space-y-1">
        {defaultSkills.map((skill) => (
          <label
            key={skill.name}
            className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted/50"
          >
            <input
              type="checkbox"
              className="size-4 shrink-0 rounded border-border accent-primary"
              checked={selectedSet.has(skill.name)}
              onChange={() => toggle(skill.name)}
            />
            <FileText className="size-3.5 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <span className="font-medium">{skill.name}</span>
              {skill.description && (
                <span className="ml-2 text-muted-foreground">{skill.description}</span>
              )}
            </div>
          </label>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {locale === "zh-CN"
          ? `已选择 ${defaultSkills.length} 个技能中的 ${selected.length} 个`
          : `${selected.length} of ${defaultSkills.length} skills selected`}
      </p>
    </div>
  );
}
