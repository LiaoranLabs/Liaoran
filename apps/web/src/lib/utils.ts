import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Parse a server timestamp as UTC (server uses SQLite datetime('now') which may omit the Z suffix). */
export function parseUTC(value: string | Date): Date {
  if (value instanceof Date) return value;
  if (!value.endsWith("Z") && !value.includes("+")) {
    return new Date(value + "Z");
  }
  return new Date(value);
}

/**
 * Return a shallow copy of `obj` with the listed keys removed when their
 * value is `null`. Used by collection `onInsert` handlers to satisfy Zod
 * CreateXxxInput schemas — they declare optional fields without `.nullable()`,
 * so a `null` value (which the DB cache shape carries for unset fields) is
 * rejected. Other null fields the schema accepts pass through unchanged.
 */
export function stripNullFields<T extends object>(
  obj: T,
  keys: readonly (keyof T)[],
): T {
  const body = { ...obj } as Record<string, unknown>;
  for (const key of keys) {
    if (body[key as string] === null) {
      delete body[key as string];
    }
  }
  return body as T;
}
