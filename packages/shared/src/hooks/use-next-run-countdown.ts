import { useEffect, useReducer } from "react";
import { translate, type Locale } from "../locales/index";
import type { Task } from "../schemas/index";
import {
  buildTaskReminderRequests,
  REMINDER_DELIVERY_GRACE_MS,
} from "../task-reminders";
import {
  formatRelativeTime,
  getRelativeTimeRefreshDelay,
} from "../util/date-display";

export function useNextRunCountdown(task: Task, enabled: boolean, locale: Locale) {
  const [tick, refresh] = useReducer((value: number) => value + 1, 0);
  const now = new Date();
  const dueDate = enabled
    ? buildTaskReminderRequests({ task, now, isAutomation: true })[0]?.triggerAt
    : undefined;
  const dueTime = dueDate?.getTime() ?? null;
  const isDue = dueTime != null && dueTime <= now.getTime();

  useEffect(() => {
    if (dueTime == null) return;
    const currentTime = Date.now();
    const nextChangeAt = isDue
      ? dueTime + REMINDER_DELIVERY_GRACE_MS + 1
      : dueTime;
    const delay = Math.min(
      getRelativeTimeRefreshDelay(dueTime, currentTime),
      Math.max(1, nextChangeAt - currentTime),
    );
    const id = setTimeout(refresh, delay);
    return () => clearTimeout(id);
  }, [dueTime, isDue, tick]);

  return {
    refresh,
    countdown: dueDate
      ? {
          dueDate,
          text: isDue
            ? translate(locale, "task.detail.waitingRun")
            : `${translate(locale, "task.detail.nextRunAt")} · ${formatRelativeTime(dueDate, locale, now)}`,
        }
      : null,
  };
}
