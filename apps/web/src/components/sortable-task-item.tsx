import type { Task } from "@liaoran/shared";
import { useSortable } from "@dnd-kit/react/sortable";
import { GripVertical } from "lucide-react";
import { TaskItem, type TaskItemSurface } from "@/components/task-item";
import { SORTABLE_PLUGINS } from "@/components/projects/dnd";

export interface SortableTaskItemProps {
  task: Task;
  index: number;
  group: string;
  surface?: TaskItemSurface;
  /** Extra data attached to the drag source; merged with { type, task, group }. */
  data?: Record<string, unknown>;
  dragDisabled?: boolean;
}

/**
 * TaskItem wrapped in a sortable, with a hover-revealed drag handle in the
 * left gutter. Reused across list views and the calendar so the same drag
 * affordance appears wherever a task can be dragged.
 */
export function SortableTaskItem({
  task,
  index,
  group,
  surface,
  data,
  dragDisabled,
}: SortableTaskItemProps) {
  const { ref, isDragging } = useSortable({
    id: task.id,
    index,
    type: "task",
    accept: "task",
    group,
    data: { type: "task", task, group, ...data },
    disabled: dragDisabled,
    plugins: SORTABLE_PLUGINS,
  });
  return (
    <div
      ref={ref}
      className={`group relative pl-5 ${isDragging ? "rounded-md bg-background shadow-lg" : ""}`}
    >
      {!dragDisabled && (
        <button
          type="button"
          aria-label="Drag to reorder"
          className="absolute left-0 top-1/2 flex h-6 w-5 -translate-y-1/2 cursor-grab items-center justify-center opacity-0 transition group-hover:opacity-100 focus:opacity-100"
        >
          <GripVertical className="h-3.5 w-3.5 text-muted-foreground" />
        </button>
      )}
      <TaskItem task={task} surface={surface} />
    </div>
  );
}
