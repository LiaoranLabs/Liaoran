import { ArrowLeft } from "lucide-react";
import { useMemo } from "react";
import { Link, Navigate, useParams } from "react-router";
import { TaskDetailDialog } from "./task-detail-dialog";
import { TaskItem } from "./task-item";
import { FILTERS_BY_KEY, type FilterKey } from "./filters";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";

function isKnownFilter(key: string): key is FilterKey {
  return key in FILTERS_BY_KEY;
}

export function FilterDetailPage() {
  const { t } = useI18n();
  const { filterKey } = useParams<{ filterKey: string }>();
  const def =
    filterKey && isKnownFilter(filterKey) ? FILTERS_BY_KEY[filterKey] : null;
  // Server-scope filters (e.g. coach-runs) need a different dataset; ask
  // the API for the right slice rather than filtering the default list.
  const serverKind: "coach-meta" | undefined =
    def?.serverScope === "coach-meta" ? "coach-meta" : undefined;
  const { data: tasks = [], isLoading } = useTasks({ kind: serverKind });

  const matched = useMemo(
    () => (def ? tasks.filter(def.match) : []),
    [tasks, def],
  );

  if (!def) {
    return <Navigate to="/filters" replace />;
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border px-6 py-4">
        <Link
          to="/filters"
          className="rounded-md p-1 text-muted-foreground hover:bg-accent/40 hover:text-foreground"
          aria-label={t("filters.title")}
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <h1 className="text-xl font-semibold">{t(def.labelKey)}</h1>
        <span className="text-xs text-muted-foreground">({matched.length})</span>
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {isLoading ? (
          <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
        ) : matched.length === 0 ? (
          <div className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            {t("filters.empty")}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {matched.map((task) => (
              <TaskItem key={task.id} task={task} />
            ))}
          </div>
        )}
      </div>
      <TaskDetailDialog />
    </div>
  );
}
