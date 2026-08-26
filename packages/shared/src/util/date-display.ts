
import { DAY_MS } from "../constants.ts";
import type { Locale } from "../locales/schema.ts";
import {
  formatLocalDate,
  formatLocalDateTime,
  formatLocalTime,
  isEndOfDay,
} from "./date.ts";




type DateDisplayLocale = Locale | string;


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


export function formatTaskDatePickerDate(
  d: Date,
  locale: DateDisplayLocale,
): string {
  void locale;
  return formatLocalDate(d);
}


export function formatTaskDatePickerTime(
  d: Date,
  locale: DateDisplayLocale,
): string {
  void locale;
  return formatLocalTime(d);
}


export function formatDatePickerChip(
  d: Date,
  locale: DateDisplayLocale,
  now: Date = new Date(),
): string {
  void locale;
  void now;
  return isEndOfDay(d) ? formatLocalDate(d) : formatLocalDateTime(d);
}


export function formatDateFieldValue(
  d: Date,
  locale: DateDisplayLocale,
  now: Date = new Date(),
): string {
  void locale;
  void now;
  return isEndOfDay(d) ? formatLocalDate(d) : formatLocalDateTime(d);
}

const RELATIVE_FORMATTERS = new Map<string, Intl.RelativeTimeFormat | null>();
const ABSOLUTE_FORMATTERS = new Map<string, Intl.DateTimeFormat | null>();
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;


function getCachedFormatter<T>(
  cache: Map<string, T | null>,
  locale: string,
  create: () => T | null,
): T | undefined {
  let formatter = cache.get(locale);
  if (formatter === undefined) {
    try {
      formatter = create();
    } catch {
      formatter = null;
    }
    cache.set(locale, formatter);
  }
  return formatter ?? undefined;
}

function getRelativeTimeFormatter(
  locale: string,
): Intl.RelativeTimeFormat | undefined {



  if (typeof Intl.RelativeTimeFormat !== "function") return undefined;
  return getCachedFormatter(RELATIVE_FORMATTERS, locale, () =>
    Intl.RelativeTimeFormat.supportedLocalesOf(locale).length > 0
      ? new Intl.RelativeTimeFormat(locale, { numeric: "auto" })
      : null,
  );
}

function formatAbsoluteTimeFallback(date: Date, locale: string): string {
  if (typeof Intl.DateTimeFormat !== "function") {
    return formatLocalDateTime(date);
  }
  const formatter = getCachedFormatter(ABSOLUTE_FORMATTERS, locale, () =>
    Intl.DateTimeFormat.supportedLocalesOf(locale).length > 0
      ? new Intl.DateTimeFormat(locale, {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        })
      : null,
  );
  return formatter ? formatter.format(date) : formatLocalDateTime(date);
}


export function getRelativeTimeRefreshDelay(
  target: Date | string | number,
  now: Date | string | number = new Date(),
): number {
  const diffMs = new Date(target).getTime() - new Date(now).getTime();
  return Math.abs(diffMs) < HOUR_MS ? MINUTE_MS : HOUR_MS;
}


export function formatRelativeTime(
  target: Date | string | number,
  locale: string,
  now: Date | string | number = new Date(),
): string {
  const date = new Date(target);
  const formatter = getRelativeTimeFormatter(locale);
  if (!formatter) return formatAbsoluteTimeFallback(date, locale);

  const diffMs = date.getTime() - new Date(now).getTime();
  const abs = Math.abs(diffMs);
  if (abs < HOUR_MS) {
    return formatter.format(Math.round(diffMs / MINUTE_MS), "minute");
  }
  if (abs < DAY_MS) {
    return formatter.format(Math.round(diffMs / HOUR_MS), "hour");
  }
  return formatter.format(Math.round(diffMs / DAY_MS), "day");
}
