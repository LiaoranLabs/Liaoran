import {
  formatLocalDate,
  formatLocalDateTime,
  formatLocalTime,
  parseDateOrNull,
} from "../util/date.ts";

export function formatStepTimestamp(
  timestamp: string | null | undefined,
  { seconds = true } = {},
): string {
  const date = parseDateOrNull(timestamp);
  return date ? formatLocalDateTime(date, { seconds }) : "";
}

export function formatStepRange(
  steps: readonly { timestamp: string }[],
): string {
  const end = parseDateOrNull(steps.at(-1)?.timestamp);
  const start = parseDateOrNull(steps[0]?.timestamp) ?? end;
  if (!start) return "";
  const from = formatLocalDateTime(start, { seconds: true });
  if (!end) return from;
  const to = formatLocalDateTime(end, { seconds: true });
  if (from === to) return from;
  const sameDay = formatLocalDate(start) === formatLocalDate(end);
  return `${from} – ${sameDay ? formatLocalTime(end, { seconds: true }) : to}`;
}
