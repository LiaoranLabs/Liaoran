import type { Task } from "@liaoran/shared";
import { useNextRunCountdown as useSharedCountdown } from "@liaoran/shared/hooks/use-next-run-countdown";
import { useEffect } from "react";
import { useI18n } from "@/lib/i18n";
import { dueDateTone } from "@/lib/task-due";

export function useNextRunCountdown(task: Task, enabled: boolean) {
  const { locale } = useI18n();
  const { countdown, refresh } = useSharedCountdown(task, enabled, locale);

  useEffect(() => {
    if (!enabled) return;
    const onVisibilityChange = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [enabled, refresh]);

  return countdown
    ? { text: countdown.text, tone: dueDateTone(countdown.dueDate) }
    : null;
}
