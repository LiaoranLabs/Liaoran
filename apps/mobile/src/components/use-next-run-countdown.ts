import { getDueDateTier, type Task } from "@liaoran/shared";
import { useNextRunCountdown as useSharedCountdown } from "@liaoran/shared/hooks/use-next-run-countdown";
import { useEffect } from "react";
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

export function useNextRunCountdown(task: Task, enabled: boolean) {
  const { locale } = useI18n();
  const { countdown, refresh } = useSharedCountdown(task, enabled, locale);

  useEffect(() => {
    if (!enabled) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, [enabled, refresh]);

  return countdown
    ? { text: countdown.text, tone: dueDateTone(countdown.dueDate) }
    : null;
}
