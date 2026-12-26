import type { Task } from "@liaoran/shared";
import { useSortable } from "@dnd-kit/react/sortable";
import { GripVertical } from "lucide-react";
import { memo } from "react";
import { TaskItem, type TaskItemSurface } from "@/components/task-item";
import { VirtualTaskList } from "@/components/virtual-task-list";
import { SORTABLE_PLUGINS, TASK_SENSORS } from "@/components/projects/dnd";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

interface TaskGroupProps {
  group: string;
  surface?: TaskItemSurface;
  dragDisabled?: boolean;
}

export function SortableTaskList({
  tasks,
  estimateSize = 69,
  ...group
}: TaskGroupProps & { tasks: Task[]; estimateSize?: number }) {
  const focusTaskId = useUiStore((s) => s.taskListFocusTaskId);
  if (!tasks.length) return null;
  return (
    <VirtualTaskList
      tasks={tasks}
      estimateSize={estimateSize}
      focusTaskId={focusTaskId}
    >
      {(task, index) => (
        <SortableTaskItem task={task} index={index} {...group} />
      )}
    </VirtualTaskList>
  );
}

const SortableTaskItem = memo(function SortableTaskItem({
  task,
  index,
  group,
  surface,
  dragDisabled,
}: TaskGroupProps & { task: Task; index: number }) {
  const { ref, handleRef, isDragging } = useSortable({
    id: task.id,
    index,
    type: "task",
    accept: "task",
    group,
    data: { type: "task", task, group },
    disabled: dragDisabled,
    sensors: TASK_SENSORS,
    plugins: SORTABLE_PLUGINS,
  });
  return (
    <div
      ref={ref}
      className={cn(
        "sortable-task group/drag relative pr-2 pl-5 transition-colors @lg/task-sheet:pr-4 @lg/task-sheet:pl-6",
        isDragging
          ? "rounded-xl bg-card shadow-lg [&>.task-row]:border-t-transparent"
          : "rounded-[inherit]",
      )}
    >
      {!dragDisabled && (
        <button
          ref={handleRef}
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
});
