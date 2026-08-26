import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}


export function parseUTC(value: string | Date): Date {
  if (value instanceof Date) return value;
  if (!value.endsWith("Z") && !value.includes("+")) {
    return new Date(value + "Z");
  }
  return new Date(value);
}

export { stripNullFields } from "@liaoran/shared/util/strip-null-fields";
