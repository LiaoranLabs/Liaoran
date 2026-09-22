import {
  formatLocalDate,
  taskCalendarDate,
  taskDueDate,
  taskScheduleForDevice,
  type Task,
  type TaskSchedulePatch,
} from "@liaoran/shared";

export interface CalendarDropTarget {
  type?: string;
  iso?: string;
  task?: Task;
  group?: string;
}

export function calendarDropTargetIso(
  target?: CalendarDropTarget,
): string | null {
  if (!target) return null;
  if (target.type === "day" && target.iso) return target.iso;
  if (target.group === "calendar:overdue") return "overdue";
  if (target.group?.startsWith("calendar:day:")) {
    return target.group.slice("calendar:day:".length);
  }
  const date =
    target.type === "task" && target.task
      ? taskCalendarDate(target.task)
      : null;
  return date ? formatLocalDate(date) : null;
}

export function calendarReschedulePatch(
  task: Task,
  targetIso: string,
): TaskSchedulePatch & { dueDate: Date } {
  const { time, timezone } = taskScheduleForDevice(task);
  return { dueDate: taskDueDate(targetIso, time, timezone), time, timezone };
}
