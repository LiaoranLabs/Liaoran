import { formatLocalTime } from "../util/date.ts";

export function formatStepTimestamp(timestamp: string): string {
  const d = new Date(timestamp);
  return formatLocalTime(d, { seconds: true });
}
