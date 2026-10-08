import type { Task } from "@liaoran/shared";
import {
  AUTOMATION_PAUSED_STATUSES,
  TERMINAL_STATUSES,
} from "@liaoran/shared/task-reminders";
import { taskScheduleTime } from "@liaoran/shared/task-schedule";

export interface TaskAlarm {
  id: string;
  title: string;
  triggerAt: number;
}

// Keep an unchanged, overdue occurrence in the plan: removing it would silence
// an alarm that is currently ringing. Native code never schedules past dates.
export function desiredTaskAlarms(tasks: readonly Task[]): TaskAlarm[] {
  return tasks.flatMap((task) => {
    if (
      !task.alarmEnabled ||
      task.deletedAt ||
      task.purgedAt ||
      !task.dueDate ||
      taskScheduleTime(task) == null ||
      TERMINAL_STATUSES.has(task.status) ||
      AUTOMATION_PAUSED_STATUSES.has(task.status)
    ) return [];
    const triggerAt = new Date(task.dueDate).getTime();
    return Number.isFinite(triggerAt)
      ? [{ id: task.id, title: task.title, triggerAt }]
      : [];
  });
}
