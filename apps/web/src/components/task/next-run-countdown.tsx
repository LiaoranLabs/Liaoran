import { buildTaskReminderRequests, type Task } from "@liaoran/shared";
import {
  formatRelativeTime,
  getRelativeTimeRefreshDelay,
} from "@liaoran/shared/util/date-display";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { dueDateTone } from "@/lib/task-due";

/** Live relative time for a Liaoran-owned task's next wake-up.
 * It updates only as precisely as the rendered label can change. */
export function useNextRunCountdown(task: Task, enabled: boolean) {
  const { t, locale } = useI18n();
  const [tick, setTick] = useState(0);
  const nextRun = enabled
    ? buildTaskReminderRequests({
        task,
        now: new Date(),
        isAutomation: true,
      })[0]
    : undefined;
  const dueDate = nextRun?.triggerAt ?? null;
  const dueTime = dueDate?.getTime() ?? null;

  useEffect(() => {
    if (dueTime == null) return;
    const id = setTimeout(
      () => setTick((value) => value + 1),
      getRelativeTimeRefreshDelay(dueTime),
    );
    return () => clearTimeout(id);
  }, [dueTime, tick]);

  if (!dueDate) return null;
  return {
    text: `${t("task.detail.nextRunAt")} · ${formatRelativeTime(dueDate, locale)}`,
    tone: dueDateTone(dueDate),
  };
}
