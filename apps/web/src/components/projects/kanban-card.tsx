import type { Task } from "@liaoran/shared";
import { useSortable } from "@dnd-kit/react/sortable";
import { useUiStore } from "@/stores/ui";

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

export function KanbanCard({
  task,
  index,
  columnId,
}: {
  task: Task;
  index: number;
  columnId: string;
}) {
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const { ref, isDragging } = useSortable({
    id: task.id,
    index,
    type: "task",
    accept: "task",
    group: columnId,
    data: { type: "task", task, columnId },
  });

  const contexts = parseJsonArray(task.contexts);

  return (
    <div
      ref={ref}
      onClick={() => openTaskDetail(task.id)}
      className={`cursor-pointer rounded-md border border-border bg-background px-3 py-2 text-sm shadow-sm transition hover:bg-accent/40 ${
        isDragging ? "opacity-50" : ""
      }`}
    >
      <div className="font-medium leading-tight">{task.title}</div>
      {contexts.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {contexts.map((c) => (
            <span
              key={c}
              className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[10px] text-blue-400"
            >
              {c}
            </span>
          ))}
        </div>
      )}
      {task.status !== "next" && task.status !== "in_progress" && (
        <div className="mt-1 text-[10px] uppercase tracking-wide text-muted-foreground">
          {task.status}
        </div>
      )}
    </div>
  );
}
