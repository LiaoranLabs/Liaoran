import {
  addDays,
  taskCalendarDate,
  formatLocalDate,
  startOfDay,
  type Task,
} from "@liaoran/shared";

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
    const dueDate = taskCalendarDate(task);
    if (!dueDate) continue;
    const iso = isoForDate(startOfDay(dueDate));
    const bucket = buckets.get(iso);
    if (bucket) bucket.push(task);
  }

  return sections;
}
