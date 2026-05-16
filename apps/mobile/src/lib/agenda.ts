import type { Task } from "@liaoran/shared";

export interface DaySection {
  iso: string;
  date: Date;
  title: string;
  data: Task[];
}

export function startOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

export function addDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

function isoForDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatDayHeader(date: Date, today: Date): string {
  const d = startOfDay(date);
  const t = startOfDay(today);
  const dayMs = 24 * 60 * 60 * 1000;
  const diff = Math.round((d.getTime() - t.getTime()) / dayMs);

  if (diff === 0) {
    return `Today · ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
  }
  if (diff === 1) {
    return `Tomorrow · ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
  }
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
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
    if (!task.dueDate) continue;
    const iso = isoForDate(startOfDay(task.dueDate));
    const bucket = buckets.get(iso);
    if (bucket) bucket.push(task);
  }

  return sections;
}
