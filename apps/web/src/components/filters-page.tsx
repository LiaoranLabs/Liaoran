import { useMemo } from "react";
import { Link } from "react-router";
import { TaskDetailDialog } from "./task-detail-dialog";
import { FILTERS } from "./filters";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";

export function FiltersPage() {
  const { t } = useI18n();
  const { data: tasks = [] } = useTasks();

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
      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FILTERS.map((f) => {
            const Icon = f.icon;
            const count = counts[f.key] ?? 0;
            return (
              <Link
                key={f.key}
                to={`/filters/${f.key}`}
                className="flex items-center gap-3 rounded-lg border border-border bg-card/40 px-4 py-3 transition hover:border-border/80 hover:bg-accent/30"
              >
                <Icon className="h-5 w-5 text-muted-foreground" />
                <div className="flex-1 truncate text-sm font-medium">
                  {t(f.labelKey)}
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {count}
                </span>
              </Link>
            );
          })}
        </div>
      </div>
      <TaskDetailDialog />
    </div>
  );
}
