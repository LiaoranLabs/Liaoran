import { DAY_MS } from "../constants.ts";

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
