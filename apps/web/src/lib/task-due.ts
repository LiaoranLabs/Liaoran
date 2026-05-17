import type { Task } from "@liaoran/shared";

function toDate(value: Task["dueDate"]): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDueDate(value: Task["dueDate"]): string {
  const d = toDate(value);
  if (!d) return "";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * Text-tone tier for a due date — overdue / today / this week / later.
 * Used by the list view directly and by the kanban card (which pairs
 * it with a matching `dueDateChipClasses` background).
 */
export function dueDateTone(value: Task["dueDate"]): string {
  const d = toDate(value);
  if (!d) return "";
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const diffDays = (d.getTime() - startOfToday.getTime()) / 86_400_000;
  if (diffDays < 0) return "text-red-400";
  if (diffDays < 1) return "text-amber-400";
  if (diffDays < 7) return "text-foreground";
  return "text-muted-foreground";
}

/**
 * Pill background + text classes for a due date. Mirrors `dueDateTone`'s
 * tiers; the kanban card uses this so an overdue task reads as a red
 * pill, today's as amber, etc.
 */
export function dueDateChipClasses(value: Task["dueDate"]): string {
  const d = toDate(value);
  if (!d) return "bg-muted text-muted-foreground";
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const diffDays = (d.getTime() - startOfToday.getTime()) / 86_400_000;
  if (diffDays < 0) return "bg-red-500/10 text-red-400";
  if (diffDays < 1) return "bg-amber-500/10 text-amber-400";
  if (diffDays < 7) return "bg-muted text-foreground";
  return "bg-muted text-muted-foreground";
}
