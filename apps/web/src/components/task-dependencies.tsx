import type { Task } from "@liaoran/shared";
import { Link2 } from "lucide-react";
import { useMemo } from "react";
import { useTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";

function parseIds(value: unknown): string[] {
  if (Array.isArray(value)) return value as string[];
  if (typeof value !== "string" || value.length === 0) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function DependencyChip({ taskId }: { taskId: string }) {
  const { data: task } = useTask(taskId);
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);

  return (
    <button
      type="button"
      onClick={() => openTaskDetail(taskId)}
      className="inline-flex items-center gap-1 rounded border border-border bg-muted/30 px-2 py-0.5 text-xs hover:bg-accent/40"
    >
      <Link2 className="h-3 w-3 text-muted-foreground" />
      <span className="max-w-56 truncate">
        {task?.title ?? taskId.slice(0, 8)}
      </span>
      {task?.status === "done" && (
        <span className="text-xs text-emerald-700 dark:text-emerald-400">✓</span>
      )}
    </button>
  );
}

export function TaskDependencies({ task }: { task: Task }) {
  const { t } = useI18n();
  const blockedBy = useMemo(() => parseIds(task.blockedBy), [task.blockedBy]);
  const blocks = useMemo(() => parseIds(task.blocks), [task.blocks]);

  if (blockedBy.length === 0 && blocks.length === 0) return null;

  return (
    <div className="space-y-3">
      {blockedBy.length > 0 && (
        <div>
          <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Link2 className="h-3.5 w-3.5" />
            {t("task.detail.blockedBy")}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {blockedBy.map((id) => (
              <DependencyChip key={id} taskId={id} />
            ))}
          </div>
        </div>
      )}
      {blocks.length > 0 && (
        <div>
          <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Link2 className="h-3.5 w-3.5" />
            {t("task.detail.blocks")}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {blocks.map((id) => (
              <DependencyChip key={id} taskId={id} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
