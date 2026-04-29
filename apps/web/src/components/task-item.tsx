import type { Task } from "@liaoran/shared";
import { Check, Trash2 } from "lucide-react";
import { useDeleteTask, useUpdateTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";

function parseJsonArray(value: unknown): string[] {
  if (Array.isArray(value)) return value as string[];
  if (typeof value !== "string" || value.length === 0) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function TaskItem({ task }: { task: Task }) {
  const { t } = useI18n();
  const update = useUpdateTask();
  const del = useDeleteTask();

  const contexts = parseJsonArray(task.contexts);

  return (
    <div className="flex items-start gap-3 rounded-md border border-border bg-background px-3 py-2.5">
      <button
        onClick={() => update.mutate({ taskId: task.id, status: "done" })}
        className="mt-0.5 flex h-5 w-5 items-center justify-center rounded border border-muted-foreground/40 hover:border-primary"
        title={t("task.markDone")}
      >
        <Check className="h-3 w-3 opacity-0 hover:opacity-100" />
      </button>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium">{task.title}</div>
        {contexts.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {contexts.map((c) => (
              <span key={c} className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[10px] text-blue-400">
                {c}
              </span>
            ))}
          </div>
        )}
      </div>
      <button
        onClick={() => del.mutate(task.id)}
        className="text-muted-foreground hover:text-destructive"
        title={t("task.delete")}
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}
