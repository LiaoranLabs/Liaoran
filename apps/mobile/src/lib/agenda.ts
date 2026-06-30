import {
  addDays,
  formatLocalDate,
  startOfDay,
  type Task,
} from "@liaoran/shared";
import { coerceTaskDate } from "./task-dates";

// Re-export so existing callers keep working without rewriting every
// import site for the shared package's surface.
export { addDays, startOfDay };

export interface DaySection {
  iso: string;
  date: Date;
  title: string;
  data: Task[];
}

function isoForDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatDayHeader(date: Date, today: Date): string {
  const d = startOfDay(date);
  void today;
  return formatLocalDate(d);
}

export interface GroupOptions {
  from: Date;
  windowDays: number;
}

export function groupTasksByDay(
  tasks: Task[],
  opts: GroupOptions,
): DaySection[] {
  const from = startOfDay(opts.from);
  const buckets = new Map<string, Task[]>();

  const sections: DaySection[] = [];
  for (let i = 0; i < opts.windowDays; i++) {
    const date = addDays(from, i);
    const iso = isoForDate(date);
    const data: Task[] = [];
    buckets.set(iso, data);
    sections.push({
      iso,
      date,
      title: formatDayHeader(date, from),
      data,
    });
  }

  for (const task of tasks) {
    const dueDate = coerceTaskDate(task.dueDate);
    if (!dueDate) continue;
    const iso = isoForDate(startOfDay(dueDate));
    const bucket = buckets.get(iso);
    if (bucket) bucket.push(task);
  }

  return sections;
}
