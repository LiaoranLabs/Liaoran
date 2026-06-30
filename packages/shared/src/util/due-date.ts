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
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Tier the due date relative to `now` (or "today"). Pure: no color or
 * class output — callers map the tier to their own palette/Tailwind
 * class so web and mobile can share the bucketing without sharing
 * styling.
 *
 *  overdue  — strictly before today
 *  today    — within today (less than 1 calendar day away)
 *  this-week — within the next 7 days
 *  later    — anything else
 *
 * Returns `null` when the value is missing or invalid.
 */
export function getDueDateTier(
  value: Date | string | null | undefined,
  now: Date = new Date(),
): DueTier | null {
  const d = toDate(value);
  if (!d) return null;
  // daysBetween normalizes both ends to local midnight and rounds, so the
  // today/this-week boundary stays correct across DST; a raw
  // ms / 86_400_000 division shifts it by an hour twice a year.
  const diffDays = daysBetween(now, d);
  if (diffDays < 0) return "overdue";
  if (diffDays < 1) return "today";
  if (diffDays < 7) return "this-week";
  return "later";
}

/** Fixed date chip with optional 24h time. Empty string for missing/invalid input. */
export function formatDueDate(
  value: Date | string | null | undefined,
  nowOrOptions: Date | FormatDueDateOptions = new Date(),
): string {
  const d = toDate(value);
  if (!d) return "";
  void nowOrOptions;
  return isEndOfDay(d) ? formatLocalDate(d) : formatLocalDateTime(d);
}
