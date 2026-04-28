import { useEffect } from "react";
import { Bot } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/lib/i18n";
import { usePersonas, type Persona } from "@/hooks/use-personas";

const DEFAULT_SELECTED = ["project-manager", "full-stack-developer"];

export function PersonaPicker({
  selected,
  onChange,
}: {
  selected: string[] | null;
  onChange: (selected: string[]) => void;
}) {
  const { t } = useI18n();
  const { data: personas = [], isLoading } = usePersonas();

  useEffect(() => {
    if (selected !== null) return;
    if (personas.length === 0) return;
    const defaults = personas
      .filter((p) => DEFAULT_SELECTED.includes(p.key))
      .map((p) => p.key);
    onChange(defaults);
  }, [personas]);

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-16 rounded-lg" />
        ))}
      </div>
    );
  }

  function toggle(persona: Persona) {
    const current = selected ?? [];
    const next = current.includes(persona.key)
      ? current.filter((k) => k !== persona.key)
      : [...current, persona.key];
    onChange(next);
  }

  const effective = selected ?? [];

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {personas.map((persona) => {
        const isSelected = effective.includes(persona.key);
        return (
          <button
            key={persona.key}
            type="button"
            onClick={() => toggle(persona)}
            className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
              isSelected
                ? "border-primary/50 bg-primary/10"
                : "border-border hover:border-primary/30"
            }`}
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              <Bot className="h-4 w-4" />
            </div>
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{persona.displayName}</span>
                {isSelected && (
                  <Badge variant="secondary" className="text-[10px]">
                    {t("personaPicker.selected")}
                  </Badge>
                )}
              </div>
              <span className="text-xs text-muted-foreground line-clamp-2">
                {persona.systemPrompt.split("\n")[0]}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
