import { useEffect, useState } from "react";
import { formatRelativeTime } from "@liaoran/shared/util/date-display";
import { dueDateTone } from "@/lib/task-due";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Live countdown to a Liaoran task's next run. Refresh cadence
 * follows the distance (minutely under an hour, then hourly) so a
 * far-out run doesn't tick 1440 times a day for the same label. */
export function NextRunCountdown({ due }: { due: string | Date }) {
  const { locale } = useI18n();
  const [, setTick] = useState(0);
  const diffMs = new Date(due).getTime() - Date.now();
  useEffect(() => {
    const delay = Math.abs(diffMs) < 3_600_000 ? 60_000 : 3_600_000;
    const id = setTimeout(() => setTick((n) => n + 1), delay);
    return () => clearTimeout(id);
  });
  return (
    <span className={cn("text-xs tabular-nums", dueDateTone(new Date(due)))}>
      {formatRelativeTime(due, locale)}
    </span>
  );
}
