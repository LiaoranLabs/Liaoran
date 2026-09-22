import { formatTaskSchedule, type TaskSchedule } from "../task-schedule.ts";
import type { Locale } from "../locales/schema.ts";
import {
  daysBetween,
  formatLocalDate,
  formatLocalDateTime,
  isEndOfDay,
} from "./date.ts";

export type DueTier = "overdue" | "today" | "this-week" | "later";

export interface FormatDueDateOptions {
  locale?: Locale;
  now?: Date;
  schedule?: TaskSchedule;
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function getDueDateTier(
  value: Date | string | null | undefined,
  now: Date = new Date(),
): DueTier | null {
  const d = toDate(value);
  if (!d) return null;

  const diffDays = daysBetween(now, d);
  if (diffDays < 0) return "overdue";
  if (diffDays < 1) return "today";
  if (diffDays < 7) return "this-week";
  return "later";
}

export function formatDueDate(
  value: Date | string | null | undefined,
  nowOrOptions: Date | FormatDueDateOptions = new Date(),
): string {
  const d = toDate(value);
  if (!d) return "";
  if (!(nowOrOptions instanceof Date) && nowOrOptions.schedule?.timezone) {
    return formatTaskSchedule({ ...nowOrOptions.schedule, dueDate: d }) ?? "";
  }
  return isEndOfDay(d) ? formatLocalDate(d) : formatLocalDateTime(d);
}
