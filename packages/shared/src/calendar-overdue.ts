import type { Task } from "./schemas/index.ts";
import { overdueDropDueDate } from "./task-filters.ts";
import { reorderTaskOrderWrite, taskOrderScope } from "./task-order.ts";
import { moveTaskToDate, taskCalendarDate } from "./task-schedule.ts";
import { startOfDay } from "./util/date.ts";

export function calendarOverdueDropPatch(
  task: Task,
  ordered: Task[],
  now = new Date(),
): Partial<Pick<Task, "dueDate" | "time" | "timezone" | "orderNums">> | null {
  const date = taskCalendarDate(task);
  const alreadyOverdue = date !== null && date < startOfDay(now);
  const schedule = alreadyOverdue
    ? {}
    : moveTaskToDate(task, overdueDropDueDate(ordered, task.id, now));
  const updated = ordered.map((item) =>
    item.id === task.id ? { ...item, ...schedule } : item,
  );
  const order = reorderTaskOrderWrite(
    updated,
    task.id,
    taskOrderScope.calendarOverdue(),
  );
  if (alreadyOverdue && !order) return null;
  return { ...schedule, ...order?.patch };
}
