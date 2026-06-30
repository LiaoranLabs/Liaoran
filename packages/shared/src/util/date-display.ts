import type { Locale } from "../locales/schema.ts";
import {
  formatLocalDate,
  formatLocalDateTime,
  formatLocalTime,
  isEndOfDay,
} from "./date.ts";

// Fixed date/time labels shared by the web and mobile task UIs.
// End-of-day values are treated as "date only" (the sentinel emitted when
// no explicit time is set), so the time half is dropped for them.
type DateDisplayLocale = Locale | string;

/**
 * Compact due chip, dot-separated: e.g. `2026-05-03 · 09:00`.
 * Used by mobile.
 */
export function formatTaskDatePickerChip(
  d: Date,
  locale: DateDisplayLocale,
  now: Date = new Date(),
): string {
  void locale;
  void now;
  const datePart = formatLocalDate(d);
  if (isEndOfDay(d)) return datePart;
  return `${datePart} · ${formatLocalTime(d)}`;
}

/** Time only, e.g. `09:30`. Always shows two-digit minutes. */
export function formatTaskDatePickerTime(
  d: Date,
  locale: DateDisplayLocale,
): string {
  void locale;
  return formatLocalTime(d);
}

/**
 * Row value with date and optional time: e.g. `2026-05-03 · 09:30`.
 * Used by mobile.
 */
export function formatDatePickerRowValue(
  d: Date,
  locale: DateDisplayLocale,
  now: Date = new Date(),
): string {
  void locale;
  void now;
  const datePart = formatLocalDate(d);
  if (isEndOfDay(d)) return datePart;
  return `${datePart} · ${formatTaskDatePickerTime(d, locale)}`;
}

/**
 * Compact due chip: e.g. `2026-05-03 09:00`. Used by web.
 */
export function formatDatePickerChip(
  d: Date,
  locale: DateDisplayLocale,
  now: Date = new Date(),
): string {
  void locale;
  void now;
  return isEndOfDay(d) ? formatLocalDate(d) : formatLocalDateTime(d);
}

/**
 * Field value: e.g. `2026-05-03 09:30`. Used by web.
 */
export function formatDateFieldValue(
  d: Date,
  locale: DateDisplayLocale,
  now: Date = new Date(),
): string {
  void locale;
  void now;
  return isEndOfDay(d) ? formatLocalDate(d) : formatLocalDateTime(d);
}
