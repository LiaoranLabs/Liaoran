import { Temporal } from "@js-temporal/polyfill";
import { isTerminalStatus, type TaskStatus } from "./schemas/index.ts";
import { zonedTaskDate } from "./task-schedule.ts";

export interface TaskSnapshotRow {
  id: string;
  title: string;
  status: string;
  dueDate?: Date | string | null;
  time?: string | null;
  timezone?: string | null;
  isFocusedToday?: number | boolean | null;
}

export interface TaskSnapshotBucket {
  count: number;
  items: { id: string; title: string }[];
}

export interface TaskSnapshot {
  overdue: TaskSnapshotBucket;
  dueToday: TaskSnapshotBucket;
  focused: number;
  inbox: number;
}

type SnapshotEntry = { id: string; title: string; at: number };

const REVISIT_STATUSES = new Set(["someday", "reference"]);

function bucket(entries: SnapshotEntry[], limit: number): TaskSnapshotBucket {
  entries.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  return {
    count: entries.length,
    items: entries.slice(0, limit).map(({ id, title }) => ({ id, title })),
  };
}

export function buildTaskSnapshot(
  tasks: readonly TaskSnapshotRow[],
  { now, timezone, limit = 3 }: { now: Date; timezone: string; limit?: number },
): TaskSnapshot {
  const today = zonedTaskDate(now, timezone);
  const overdue: SnapshotEntry[] = [];
  const dueToday: SnapshotEntry[] = [];
  let focused = 0;
  let inbox = 0;
  for (const task of tasks) {
    if (isTerminalStatus(task.status as TaskStatus)) continue;
    if (task.status === "inbox") inbox += 1;
    if (task.isFocusedToday) focused += 1;
    if (!task.dueDate || REVISIT_STATUSES.has(task.status)) continue;
    const due = new Date(task.dueDate);
    if (!Number.isFinite(due.getTime())) continue;
    const zone = task.timezone && task.time == null ? task.timezone : timezone;
    const order = Temporal.PlainDate.compare(zonedTaskDate(due, zone), today);
    const entry = { id: task.id, title: task.title, at: due.getTime() };
    if (order < 0) overdue.push(entry);
    else if (order === 0) dueToday.push(entry);
  }
  return {
    overdue: bucket(overdue, limit),
    dueToday: bucket(dueToday, limit),
    focused,
    inbox,
  };
}
