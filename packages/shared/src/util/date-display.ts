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

/** Date part only, e.g. `2026-05-03` — for pickers that show the time
 * on a separate row. */
export function formatTaskDatePickerDate(
  d: Date,
  locale: DateDisplayLocale,
): string {
  void locale;
  return formatLocalDate(d);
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

const RELATIVE_FORMATTERS = new Map<string, Intl.RelativeTimeFormat>();

/** Locale-aware relative time, both directions ("in 3 hours" /
 * "3小时前"). Unit auto-scales: minutes under an hour, hours under a
 * day, days beyond. One formatter per locale, cached. */
export function formatRelativeTime(
  target: Date | string | number,
  locale: string,
): string {
  let rtf = RELATIVE_FORMATTERS.get(locale);
  if (!rtf) {
    rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    RELATIVE_FORMATTERS.set(locale, rtf);
  }
  const diffMs = new Date(target).getTime() - Date.now();
  const abs = Math.abs(diffMs);
  if (abs < 3_600_000) return rtf.format(Math.round(diffMs / 60_000), "minute");
  if (abs < 86_400_000) {
    return rtf.format(Math.round(diffMs / 3_600_000), "hour");
  }
  return rtf.format(Math.round(diffMs / 86_400_000), "day");
}
