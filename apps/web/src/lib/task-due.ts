import { formatDueDate, getDueDateTier, type Task } from "@liaoran/shared";

export { formatDueDate };

/** Text-tone Tailwind class per tier — list view uses this directly. */
export function dueDateTone(value: Task["dueDate"]): string {
  switch (getDueDateTier(value)) {
    case "overdue":
      return "text-due-overdue-foreground";
    case "today":
      return "text-due-today-foreground";
    case "this-week":
      return "text-foreground";
    case "later":
      return "text-muted-foreground";
    default:
      return "";
  }
}

/** Pill bg + text classes per tier — kanban card uses this so the
 *  pill matches the tone tier in feel. */
export function dueDateChipClasses(value: Task["dueDate"]): string {
  switch (getDueDateTier(value)) {
    case "overdue":
      return "bg-due-overdue text-due-overdue-foreground";
    case "today":
      return "bg-due-today text-due-today-foreground";
    case "this-week":
      return "bg-muted text-foreground";
    case "later":
    default:
      return "bg-muted text-muted-foreground";
  }
}
