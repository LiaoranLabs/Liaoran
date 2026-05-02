import { ArrowLeft, Tag } from "lucide-react";
import { useMemo } from "react";
import { Link, Navigate, useParams } from "react-router";
import { TaskDetailDialog } from "./task-detail-dialog";
import { TaskItem } from "./task-item";
import { useLabel, useLabelTasks } from "@/hooks/use-labels";
import { useI18n } from "@/lib/i18n";
import { sortTasksByDueOrCreatedDesc } from "@/lib/task-order";

export function LabelDetailPage() {
  const { t } = useI18n();
  const { labelName } = useParams<{ labelName: string }>();
  const { data: label, isLoading: labelLoading, isError } = useLabel(labelName);
  const { data: tasks = [], isLoading: tasksLoading } = useLabelTasks(labelName);
  const sortedTasks = useMemo(() => sortTasksByDueOrCreatedDesc(tasks), [tasks]);

  if (!labelName) return <Navigate to="/filters" replace />;
  if (isError) return <Navigate to="/filters" replace />;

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
        <Tag
          className="h-5 w-5"
          style={label?.color ? { color: label.color } : undefined}
        />
        <h1 className="text-xl font-semibold">{label?.name ?? ""}</h1>
        <span className="text-xs text-muted-foreground">({tasks.length})</span>
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {labelLoading || tasksLoading ? (
          <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
        ) : sortedTasks.length === 0 ? (
          <div className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            {t("filters.empty")}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {sortedTasks.map((task) => (
              <TaskItem key={task.id} task={task} />
            ))}
          </div>
        )}
      </div>
      <TaskDetailDialog />
    </div>
  );
}
