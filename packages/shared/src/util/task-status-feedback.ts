import { formatTranslation, translate, type Locale } from "../locales/index.ts";
import type { Task, TaskStatus } from "../schemas/index.ts";
import { formatDueDate } from "./due-date.ts";

export interface TaskStatusFeedback {
  message: string;
  nextOccurrence?: string;
}

export function formatTaskStatusFeedback(
  locale: Locale,
  requested: TaskStatus,
  previous: TaskStatus | undefined,
  task: Task,
): TaskStatusFeedback | null {
  if (
    requested === "done" &&
    task.status === "next" &&
    task.recurrence &&
    task.dueDate
  ) {
    return {
      message: translate(locale, "task.statusFeedback.occurrenceCompleted"),
      nextOccurrence: formatTranslation(
        locale,
        "task.statusFeedback.nextOccurrence",
        {
          date: formatDueDate(task.dueDate, { locale, schedule: task }),
        },
      ),
    };
  }
  if (task.status === previous) return null;

  const status = translate(locale, `task.status.${task.status}`);
  return {
    message:
      task.status === "done"
        ? status
        : formatTranslation(locale, "task.statusFeedback.changed", { status }),
  };
}
