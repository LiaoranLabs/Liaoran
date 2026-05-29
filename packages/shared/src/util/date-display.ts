import type { Locale } from "../locales/schema.ts";
import { isEndOfDay } from "./date.ts";

// Locale-aware date/time labels shared by the web and mobile task UIs.
// End-of-day values are treated as "date only" (the sentinel emitted when
// no explicit time is set), so the time half is dropped for them.
type DateDisplayLocale = Locale | string;

/**
 * Compact due chip, dot-separated: e.g. `May 3 · 9 AM`. Drops the year for
 * the current year and the minutes when they are `:00`. Used by mobile.
 */
export function formatTaskDatePickerChip(
  d: Date,
  locale: DateDisplayLocale,
  now: Date = new Date(),
): string {
  const sameYear = d.getFullYear() === now.getFullYear();
  const datePart = d.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
  });
  if (isEndOfDay(d)) return datePart;
  return `${datePart} · ${d.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: d.getMinutes() === 0 ? undefined : "2-digit",
  })}`;
}

/** Time only, e.g. `9:30 AM`. Always shows two-digit minutes. */
export function formatTaskDatePickerTime(
  d: Date,
  locale: DateDisplayLocale,
): string {
  return d.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Row value with weekday, dot-separated time: e.g. `Fri, May 3 · 9:30 AM`.
 * Drops the year for the current year and the time half for date-only
 * values. Used by mobile.
 */
export function formatDatePickerRowValue(
  d: Date,
  locale: DateDisplayLocale,
  now: Date = new Date(),
): string {
  const datePart = d.toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: d.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
  if (isEndOfDay(d)) return datePart;
  return `${datePart} · ${formatTaskDatePickerTime(d, locale)}`;
}

/**
 * Compact due chip using the locale's own date/time joiner: e.g. `May 3,
 * 9 AM`. Drops the year for the current year and the minutes when `:00`.
 * Used by web.
 */
export function formatDatePickerChip(
  d: Date,
  locale: DateDisplayLocale,
  now: Date = new Date(),
): string {
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleString(locale, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    ...(isEndOfDay(d)
      ? {}
      : { hour: "numeric", minute: d.getMinutes() === 0 ? undefined : "2-digit" }),
  });
}

/**
 * Field value using the locale's own date/time joiner: e.g. `May 3, 9:30
 * AM`. Drops the year for the current year and the time half for date-only
 * values; always shows two-digit minutes when timed. Used by web.
 */
export function formatDateFieldValue(
  d: Date,
  locale: DateDisplayLocale,
  now: Date = new Date(),
): string {
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleString(locale, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    ...(isEndOfDay(d) ? {} : { hour: "numeric", minute: "2-digit" }),
  });
}
