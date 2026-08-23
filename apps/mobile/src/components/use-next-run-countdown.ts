import {
  buildTaskReminderRequests,
  getDueDateTier,
  type Task,
} from "@liaoran/shared";
import {
  formatRelativeTime,
  getRelativeTimeRefreshDelay,
} from "@liaoran/shared/util/date-display";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { useI18n } from "../lib/i18n";

function dueDateTone(due: Date): string {
  switch (getDueDateTier(due)) {
    case "overdue":
      return "text-due-overdue-foreground";
    case "today":
      return "text-due-today-foreground";
    case "this-week":
      return "text-foreground";
    case "later":
    default:
      return "text-muted-foreground";
  }
}

/** Live relative time for a Liaoran-owned task's next wake-up.
 * It updates only as precisely as the rendered label can change and
 * refreshes immediately when the app returns from the background. */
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

  useEffect(() => {
    if (!enabled) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setTick((value) => value + 1);
    });
    return () => subscription.remove();
  }, [enabled]);

  if (!dueDate) return null;
  return {
    text: `${t("task.detail.nextRunAt")} · ${formatRelativeTime(dueDate, locale)}`,
    tone: dueDateTone(dueDate),
  };
}
