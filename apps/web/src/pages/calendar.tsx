import type { Task } from "@liaoran/shared";
import { CollisionPriority } from "@dnd-kit/abstract";
import {
  DragDropProvider,
  type DragEndEvent,
  useDroppable,
} from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { CalendarOff, ChevronUp } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { TaskDetailDialog } from "@/components/task-detail-dialog";
import { TaskItem } from "@/components/task-item";
import { Button } from "@/components/ui/button";
import { SORTABLE_PLUGINS } from "@/components/projects/dnd";
import { useTasks, useUpdateTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/locales/schema";

const DAY_MS = 24 * 60 * 60 * 1000;
const FORWARD_WINDOW_DAYS = 60; // how far forward we render empty-or-not

const OVERDUE_GROUP = "calendar:overdue";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function isoForDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function startOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

function dayDiff(a: Date, b: Date): number {
  const ms = startOfDay(a).getTime() - startOfDay(b).getTime();
  return Math.round(ms / DAY_MS);
}

function dayGroupId(iso: string): string {
  return `calendar:day:${iso}`;
}

function interp(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) =>
    k in vars ? String(vars[k]) : `{${k}}`,
  );
}

function isOpen(task: Pick<Task, "status">): boolean {
  return task.status !== "done" && task.status !== "archived";
}

function asDate(value: Task["dueDate"]): Date | null {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

interface DayBucket {
  iso: string;
  date: Date;
  tasks: Task[];
}

interface AgendaModel {
  overdue: Task[];
  days: DayBucket[];
}

function buildAgenda(tasks: Task[], now: Date): AgendaModel {
  const today = startOfDay(now);
  const todayMs = today.getTime();
  const horizonMs = todayMs + FORWARD_WINDOW_DAYS * DAY_MS;

  const overdue: Task[] = [];
  const byIso = new Map<string, Task[]>();

  for (const task of tasks) {
    if (!isOpen(task)) continue;
    const due = asDate(task.dueDate);
    if (!due) continue;
    const dueDay = startOfDay(due).getTime();
    if (dueDay < todayMs) {
      overdue.push(task);
    } else if (dueDay <= horizonMs) {
      const iso = isoForDate(due);
      const bucket = byIso.get(iso);
      if (bucket) bucket.push(task);
      else byIso.set(iso, [task]);
    }
    // tasks beyond horizon: silently dropped from v1; review's "Coming up"
    // already covers the next 7 days, so the calendar's value is in the
    // 0–60d window where week-over-week planning happens.
  }

  // Sort overdue oldest-first so the most-rotten items rise to the top.
  overdue.sort(
    (a, b) => +new Date(a.dueDate ?? 0) - +new Date(b.dueDate ?? 0),
  );

  // Build day buckets in chronological order; only days with tasks are
  // emitted (Things-style — empty days in the middle are noise).
  const days: DayBucket[] = Array.from(byIso.entries())
    .map(([iso, taskList]) => {
      // iso → Date in local time (parseDateString shape).
      const [y, m, d] = iso.split("-").map((p) => Number.parseInt(p, 10));
      return {
        iso,
        date: new Date(y, m - 1, d),
        tasks: taskList.slice().sort((a, b) => {
          // Within a day, sort by priority (urgent/high first), then title.
          const pri = (p: Task["priority"]): number => {
            switch (p) {
              case "urgent":
                return 0;
              case "high":
                return 1;
              case "medium":
                return 2;
              case "low":
                return 3;
              default:
                return 4;
            }
          };
          const dp = pri(a.priority) - pri(b.priority);
          if (dp !== 0) return dp;
          return a.title.localeCompare(b.title);
        }),
      };
    })
    .sort((a, b) => +a.date - +b.date);

  return { overdue, days };
}

function formatDayHeader(
  date: Date,
  iso: string,
  todayIso: string,
  tomorrowIso: string,
  t: (k: TranslationKey) => string,
  locale?: string,
): string {
  if (iso === todayIso) return t("calendar.section.today");
  if (iso === tomorrowIso) return t("calendar.section.tomorrow");
  return date.toLocaleDateString(locale, {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

interface DraggableTaskProps {
  task: Task;
  group: string;
}

function DraggableTask({ task, group }: DraggableTaskProps) {
  const { ref, isDragging } = useSortable({
    id: task.id,
    type: "task",
    accept: "task",
    group,
    data: { type: "task", task },
    plugins: SORTABLE_PLUGINS,
  });

  return (
    <div
      ref={ref}
      className={cn("transition-opacity", isDragging && "opacity-40")}
    >
      <TaskItem task={task} />
    </div>
  );
}

interface DayDropZoneProps {
  iso: string;
  group: string;
  count: number;
  children: React.ReactNode;
  /** Localized header line ("Today", "Wed May 6"). */
  heading: string;
  /** Optional sub-heading (e.g. "Drop to reschedule"). */
  subHeading?: string;
  isToday?: boolean;
  /** When true, the section is a drag SOURCE only — no drop registration,
   *  no hover affordance. Use for the virtual Overdue bucket, which isn't a
   *  real day and can't accept a meaningful dueDate. */
  dropDisabled?: boolean;
  registerRef?: (iso: string, el: HTMLElement | null) => void;
}

function DayDropZone({
  iso,
  group,
  count,
  children,
  heading,
  subHeading,
  isToday,
  dropDisabled,
  registerRef,
}: DayDropZoneProps) {
  const { t } = useI18n();
  // Hooks can't be called conditionally; pass `disabled` so dnd-kit ignores
  // collisions on this zone instead of skipping the hook.
  const { ref: dropRef, isDropTarget } = useDroppable({
    id: group,
    type: "day",
    accept: "task",
    collisionPriority: CollisionPriority.Low,
    disabled: dropDisabled ?? false,
    data: { type: "day", iso },
  });

  const captureRefs = useCallback(
    (node: HTMLElement | null) => {
      dropRef(node);
      registerRef?.(iso, node);
    },
    [dropRef, registerRef, iso],
  );

  const countLabel =
    count === 1
      ? t("calendar.dayCount.one")
      : interp(t("calendar.dayCount.many"), { count });

  return (
    <section
      ref={captureRefs}
      className={cn(
        "rounded-xl border bg-card/30 transition-colors",
        isDropTarget && !dropDisabled
          ? "border-primary/60 bg-primary/5"
          : isToday
          ? "border-primary/30"
          : dropDisabled
          ? "border-amber-500/30"
          : "border-border",
      )}
    >
      <header className="flex items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2
            className={cn(
              "text-sm font-semibold",
              isToday && "text-primary",
              dropDisabled && "text-amber-300",
            )}
          >
            {heading}
          </h2>
          <span className="text-xs text-muted-foreground">{countLabel}</span>
        </div>
        {subHeading && (
          <span className="shrink-0 text-xs text-muted-foreground">
            {subHeading}
          </span>
        )}
      </header>
      <div className="border-t border-border/60 px-3 py-2">
        <div className="flex flex-col gap-2">{children}</div>
      </div>
    </section>
  );
}

export default function CalendarPage() {
  const { t, locale } = useI18n();
  // No-arg useTasks() matches the cache key (["tasks", {}]) used by Inbox /
  // Today / Review, so the calendar shares fetched data and reflects writes
  // from those surfaces without a refetch round-trip.
  const { data: tasks = [], isLoading } = useTasks();
  const updateTask = useUpdateTask();

  const [now, setNow] = useState(() => new Date());
  // Refresh `now` once per minute so day boundaries stay live without forcing
  // a refetch.
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const agenda = useMemo(() => buildAgenda(tasks, now), [tasks, now]);

  const today = startOfDay(now);
  const todayIso = isoForDate(today);
  const tomorrowIso = isoForDate(new Date(today.getTime() + DAY_MS));

  // Collect day-section refs so the "Today" button can scroll us back.
  const dayRefs = useRef<Map<string, HTMLElement>>(new Map());
  const registerDayRef = useCallback((iso: string, el: HTMLElement | null) => {
    if (el) dayRefs.current.set(iso, el);
    else dayRefs.current.delete(iso);
  }, []);
  const scrollToToday = useCallback(() => {
    const el = dayRefs.current.get(todayIso);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      // No tasks today — fall back to the next day with tasks.
      const next = agenda.days.find((d) => d.iso >= todayIso);
      if (next) {
        const el2 = dayRefs.current.get(next.iso);
        el2?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }, [todayIso, agenda.days]);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      if (event.canceled) return;
      const sourceData = event.operation.source?.data as
        | { type: string; task?: Task }
        | undefined;
      const targetData = event.operation.target?.data as
        | { type: string; iso?: string }
        | undefined;
      if (sourceData?.type !== "task" || !sourceData.task) return;
      if (targetData?.type !== "day" || !targetData.iso) return;

      const task = sourceData.task;
      const targetIso = targetData.iso;
      // Defensive: the Overdue bucket has dropDisabled=true so dnd-kit
      // shouldn't fire a drop with iso === "overdue", but guard anyway —
      // "overdue" is not a real date and would parse to NaN below.
      if (targetIso === "overdue") return;
      const currentIso = task.dueDate ? isoForDate(asDate(task.dueDate)!) : null;
      if (currentIso === targetIso) return;

      // Build a Date at noon local time on the target day. Noon avoids any
      // DST edge that could push the date to the previous day in some zones.
      const [y, m, d] = targetIso.split("-").map((p) => Number.parseInt(p, 10));
      const newDue = new Date(y, m - 1, d, 12, 0, 0, 0);

      // useUpdateTask handles optimistic cache patching across all ["tasks"]
      // and ["tasks-query"] entries; we just dispatch + toast.
      updateTask.mutate(
        { taskId: task.id, dueDate: newDue },
        {
          onSuccess: () => {
            const niceDate = newDue.toLocaleDateString(locale, {
              weekday: "short",
              month: "short",
              day: "numeric",
            });
            toast.success(
              interp(t("calendar.reschedule.toast"), { date: niceDate }),
            );
          },
          onError: () => {
            toast.error(t("calendar.reschedule.error"));
          },
        },
      );
    },
    [updateTask, t, locale],
  );

  const hasAnything = agenda.overdue.length > 0 || agenda.days.length > 0;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-border px-6 py-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{t("calendar.title")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {t("calendar.subtitle")}
          </p>
        </div>
        {hasAnything && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={scrollToToday}
          >
            <ChevronUp className="h-3 w-3" />
            {t("calendar.todayButton")}
          </Button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-4">
        {isLoading ? (
          <div className="text-sm text-muted-foreground">{t("common.loading")}</div>
        ) : !hasAnything ? (
          <div className="rounded-xl border border-dashed border-border bg-card/30 px-6 py-10 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
              <CalendarOff className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-base font-semibold">
              {t("calendar.empty.title")}
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
              {t("calendar.empty.body")}
            </p>
          </div>
        ) : (
          <DragDropProvider onDragEnd={handleDragEnd}>
            <div className="flex flex-col gap-3">
              {agenda.overdue.length > 0 && (
                <DayDropZone
                  iso="overdue"
                  group={OVERDUE_GROUP}
                  count={agenda.overdue.length}
                  heading={t("calendar.section.overdue")}
                  subHeading={t("calendar.section.overdue.body")}
                  dropDisabled
                >
                  {agenda.overdue.map((task) => (
                    <DraggableTask
                      key={task.id}
                      task={task}
                      group={OVERDUE_GROUP}
                    />
                  ))}
                </DayDropZone>
              )}

              {agenda.days.map((bucket) => {
                const heading = formatDayHeader(
                  bucket.date,
                  bucket.iso,
                  todayIso,
                  tomorrowIso,
                  t,
                  locale,
                );
                const isToday = bucket.iso === todayIso;
                const group = dayGroupId(bucket.iso);
                // Show calendar-context relative date as a sub-heading on
                // non-today/non-tomorrow days so users get "+3d" style
                // distance feedback without parsing dates.
                const distance = dayDiff(bucket.date, today);
                const subHeading =
                  isToday || bucket.iso === tomorrowIso
                    ? bucket.date.toLocaleDateString(locale, {
                        month: "short",
                        day: "numeric",
                      })
                    : distance > 0
                    ? `+${distance}d`
                    : undefined;
                return (
                  <DayDropZone
                    key={bucket.iso}
                    iso={bucket.iso}
                    group={group}
                    count={bucket.tasks.length}
                    heading={heading}
                    subHeading={subHeading}
                    isToday={isToday}
                    registerRef={registerDayRef}
                  >
                    {bucket.tasks.map((task) => (
                      <DraggableTask key={task.id} task={task} group={group} />
                    ))}
                  </DayDropZone>
                );
              })}
            </div>
          </DragDropProvider>
        )}
      </div>
      <TaskDetailDialog />
    </div>
  );
}
