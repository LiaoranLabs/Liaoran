import type { Task } from "@liaoran/shared";
import { useSortable } from "@dnd-kit/react/sortable";
import { GripVertical } from "lucide-react";
import { TaskItem, type TaskItemSurface } from "@/components/task-item";
import { SORTABLE_PLUGINS } from "@/components/projects/dnd";
import { cn } from "@/lib/utils";

export interface SortableTaskItemProps {
  task: Task;
  index: number;
  group: string;
  surface?: TaskItemSurface;

  data?: Record<string, unknown>;
  dragDisabled?: boolean;
}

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
      className={cn(
        "sortable-task group/drag relative pr-2 pl-5 transition-colors @lg/task-sheet:pr-4 @lg/task-sheet:pl-6",
        isDragging
          ? "rounded-xl bg-card shadow-lg [&>.task-row]:border-t-transparent"
          : "first:rounded-t-[inherit] last:rounded-b-[inherit]",
      )}
    >
      {!dragDisabled && (
        <button
          type="button"
          aria-label="Drag to reorder"
          className="absolute left-0 top-1/2 flex h-8 w-5 @lg/task-sheet:w-6 -translate-y-1/2 cursor-grab items-center justify-center opacity-0 transition group-hover/drag:opacity-100 focus:opacity-100"
        >
          <GripVertical className="h-3.5 w-3.5 text-muted-foreground" />
        </button>
      )}
      <TaskItem task={task} surface={surface} />
    </div>
  );
}
