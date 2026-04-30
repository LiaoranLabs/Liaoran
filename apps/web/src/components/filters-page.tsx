import { Plus, Tag } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { TaskDetailDialog } from "./task-detail-dialog";
import { LabelCreateDialog } from "./label-create-dialog";
import { FILTERS } from "./filters";
import { Button } from "@/components/ui/button";
import { useLabelsWithCounts } from "@/hooks/use-labels";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";

export function FiltersPage() {
  const { t } = useI18n();
  const { data: tasks = [] } = useTasks();
  const { data: labels = [] } = useLabelsWithCounts(null);
  const [createOpen, setCreateOpen] = useState(false);

  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const f of FILTERS) {
      out[f.key] = tasks.filter(f.match).length;
    }
    return out;
  }, [tasks]);

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 py-4">
        <h1 className="text-xl font-semibold">{t("filters.title")}</h1>
      </div>
      <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-6 py-4">
        <section className="flex flex-col gap-1">
          <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {t("filters.section.builtIn")}
          </div>
          <ul className="flex flex-col">
            {FILTERS.map((f) => {
              const Icon = f.icon;
              const count = counts[f.key] ?? 0;
              return (
                <li key={f.key}>
                  <Link
                    to={`/filters/${f.key}`}
                    className="group flex items-center gap-3 rounded-md px-2 py-2 text-sm text-muted-foreground transition hover:bg-accent/40 hover:text-foreground"
                  >
                    <Icon className="h-4 w-4" />
                    <span className="flex-1 truncate">{t(f.labelKey)}</span>
                    <span className="text-xs text-muted-foreground/70">
                      {count}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="flex flex-col gap-1">
          <div className="flex items-center justify-between px-2 pb-1">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {t("filters.section.labels")}
            </div>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setCreateOpen(true)}
              aria-label={t("filters.addLabel")}
            >
              <Plus className="h-3 w-3" />
            </Button>
          </div>
          {labels.length === 0 ? (
            <div className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
              {t("filters.labelsEmpty")}
            </div>
          ) : (
            <ul className="flex flex-col">
              {labels.map((label) => (
                <li key={label.id}>
                  <Link
                    to={`/labels/${label.id}`}
                    className="flex items-center gap-3 rounded-md px-2 py-2 text-sm text-muted-foreground transition hover:bg-accent/40 hover:text-foreground"
                  >
                    <Tag
                      className="h-4 w-4"
                      style={label.color ? { color: label.color } : undefined}
                    />
                    <span className="flex-1 truncate text-foreground">
                      {label.name}
                    </span>
                    <span className="text-xs text-muted-foreground/70">
                      {label.taskCount}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <LabelCreateDialog open={createOpen} onOpenChange={setCreateOpen} />
      <TaskDetailDialog />
    </div>
  );
}
