import { DAY_MS } from "../constants.ts";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function startOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

export function endOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(23, 59, 59, 999);
  return out;
}

/** True when `d` is the date-only sentinel (23:59:59.999 local). Used to
 *  distinguish "no specific time" from a user-picked hour. */
export function isEndOfDay(d: Date): boolean {
  return (
    d.getHours() === 23 &&
    d.getMinutes() === 59 &&
    d.getSeconds() === 59
  );
}

export function addDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

/** Whole-day delta from `from` to `to`, with both rounded to midnight. */
export function daysBetween(from: Date, to: Date): number {
  return Math.round(
    (startOfDay(to).getTime() - startOfDay(from).getTime()) / DAY_MS,
  );
}

/** Parses a date string, returning null when missing or invalid. */
export function parseDateOrNull(
  value: string | null | undefined,
): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Local calendar date display used across apps: YYYY-MM-DD. */
export function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Local time display used across apps: HH:mm or HH:mm:ss. */
export function formatLocalTime(
  d: Date,
  options: { seconds?: boolean } = {},
): string {
  const base = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return options.seconds ? `${base}:${pad2(d.getSeconds())}` : base;
}

/** Local date-time display used across apps: YYYY-MM-DD HH:mm. */
export function formatLocalDateTime(
  d: Date,
  options: { seconds?: boolean } = {},
): string {
  return `${formatLocalDate(d)} ${formatLocalTime(d, options)}`;
}
