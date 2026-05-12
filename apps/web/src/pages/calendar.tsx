import type { Task } from "@liaoran/shared";
import { CollisionPriority } from "@dnd-kit/abstract";
import {
  DragDropProvider,
  type DragEndEvent,
  type DragOverEvent,
  useDroppable,
} from "@dnd-kit/react";
import { CalendarOff, ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { SortableTaskItem } from "@/components/sortable-task-item";
import { TaskDetailDialog } from "@/components/task-detail-dialog";
import { Button } from "@/components/ui/button";
import { useCreateTask, useTasks, useUpdateTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/locales/schema";

const DAY_MS = 24 * 60 * 60 * 1000;
const FORWARD_WINDOW_DAYS = 60; // how far forward we render empty-or-not

const OVERDUE_GROUP = "calendar:overdue";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

// Locale-aware first day of week. Uses Intl.Locale#weekInfo when available
// (Chromium-based); falls back to Monday — Liaoran's primary locales (zh, en)
// both consider Monday week-start in practice.
function firstWeekday(locale?: string): number {
  try {
    const wi = (new Intl.Locale(locale ?? "en") as unknown as {
      weekInfo?: { firstDay?: number };
      getWeekInfo?: () => { firstDay: number };
    });
    const info = wi.getWeekInfo?.() ?? wi.weekInfo;
    if (info?.firstDay != null) return info.firstDay; // 1=Mon..7=Sun
  } catch {
    /* fall through */
  }
  return 1;
}

function startOfWeek(d: Date, firstDay: number): Date {
  const out = startOfDay(d);
  const dow = out.getDay() === 0 ? 7 : out.getDay(); // 1..7 Mon..Sun
  const delta = (dow - firstDay + 7) % 7;
  out.setDate(out.getDate() - delta);
  return out;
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

  const priorityRank = (p: Task["priority"]): number => {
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

  // Emit a bucket for EVERY day in the window so users can plan into
  // empty days (Todoist-style "Upcoming"). The empty-section render
  // still gets a quick-add footer + acts as a drop target.
  const days: DayBucket[] = [];
  for (let i = 0; i < FORWARD_WINDOW_DAYS; i++) {
    const d = new Date(todayMs + i * DAY_MS);
    const iso = isoForDate(d);
    const taskList = byIso.get(iso) ?? [];
    days.push({
      iso,
      date: d,
      tasks: taskList.slice().sort((a, b) => {
        const dp = priorityRank(a.priority) - priorityRank(b.priority);
        if (dp !== 0) return dp;
        return a.title.localeCompare(b.title);
      }),
    });
  }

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
  // "May 12 · Today · Tue" — date first, then a relative anchor
  // (Today/Tomorrow) when relevant, then the weekday. Matches
  // Todoist's Upcoming-view section heading.
  const monthDay = date.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
  });
  const weekday = date.toLocaleDateString(locale, { weekday: "short" });
  const relative =
    iso === todayIso
      ? t("calendar.section.today")
      : iso === tomorrowIso
      ? t("calendar.section.tomorrow")
      : null;
  return relative
    ? `${monthDay} · ${relative} · ${weekday}`
    : `${monthDay} · ${weekday}`;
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
  /** Highlight from outside — fires when the drag hovers over a task INSIDE
   *  this section (the task's sortable wins the collision, so this section's
   *  own isDropTarget stays false). Page-level dragOver resolves the day. */
  isHovered?: boolean;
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
  isHovered,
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

  const highlighted = (isDropTarget || isHovered) && !dropDisabled;
  return (
    <section
      ref={captureRefs}
      className={cn(
        "rounded-xl border bg-card/30 transition-colors",
        highlighted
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
      <div
        className={cn(
          // Min-height so empty/sparse day sections still expose a
          // generous drop target. Without it the body collapses to
          // just the quick-add row and there's almost nowhere to drop.
          "border-t border-border/60 px-3 py-2",
          !dropDisabled && "min-h-20",
        )}
      >
        <div className="flex flex-col gap-2">{children}</div>
      </div>
    </section>
  );
}

interface WeekStripProps {
  weekStart: Date;
  selectedIso: string;
  todayIso: string;
  locale?: string;
  onSelect: (iso: string) => void;
}

function WeekStrip({
  weekStart,
  selectedIso,
  todayIso,
  locale,
  onSelect,
}: WeekStripProps) {
  const weekdayFmt = useMemo(
    () => new Intl.DateTimeFormat(locale, { weekday: "narrow" }),
    [locale],
  );
  const days = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const date = new Date(weekStart);
      date.setDate(weekStart.getDate() + i);
      return { date, iso: isoForDate(date) };
    });
  }, [weekStart]);

  return (
    <div role="grid" tabIndex={-1} className="grid grid-cols-7 gap-0.5">
      {days.map(({ date, iso }) => {
        const isSelected = iso === selectedIso;
        const isToday = iso === todayIso;
        return (
          <button
            key={iso}
            type="button"
            role="gridcell"
            aria-label={iso}
            aria-selected={isSelected}
            onClick={() => onSelect(iso)}
            className={cn(
              "flex flex-col items-center gap-0.5 rounded-md px-1 py-1.5 text-xs transition-colors",
              isSelected
                ? "bg-primary/20 text-primary"
                : isToday
                ? "text-primary hover:bg-accent/40"
                : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
            )}
          >
            <span className="text-[10px] uppercase tracking-wide">
              {weekdayFmt.format(date)}
            </span>
            <span className="text-sm font-semibold">{date.getDate()}</span>
          </button>
        );
      })}
    </div>
  );
}

interface QuickAddRowProps {
  iso: string;
  /** Localized placeholder, e.g. "Add task on Today". */
  placeholder: string;
  addLabel: string;
  cancelLabel: string;
}

function QuickAddRow({
  iso,
  placeholder,
  addLabel,
  cancelLabel,
}: QuickAddRowProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const createTask = useCreateTask();

  async function submit() {
    const title = draft.trim();
    if (!title) return;
    await createTask.mutateAsync({
      title,
      // ISO date string is what CreateTaskBody.dueDate expects; the
      // server stores it as a Date. Use noon local time to avoid DST
      // boundaries shifting the date.
      dueDate: new Date(
        ...(iso.split("-").map((p, i) => (i === 1 ? +p - 1 : +p)) as [
          number,
          number,
          number,
        ]),
        12,
        0,
      ).toISOString(),
    });
    setDraft("");
    setOpen(false);
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
      >
        <span className="text-base leading-none">+</span>
        {addLabel}
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-2 px-3 py-2">
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setDraft("");
            setOpen(false);
          }
        }}
        placeholder={placeholder}
        className="h-8 rounded-md border border-border bg-background px-2 text-sm focus:outline-none focus:ring-1 focus:ring-primary"
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={submit}
          disabled={!draft.trim() || createTask.isPending}
        >
          {addLabel}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setDraft("");
            setOpen(false);
          }}
        >
          {cancelLabel}
        </Button>
      </div>
    </div>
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
  // Smooth-scroll a day's section into view. Falls forward to the next day
  // with tasks if the requested day is empty (empty days aren't rendered).
  const scrollToDay = useCallback(
    (iso: string) => {
      const el = dayRefs.current.get(iso);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      const next = agenda.days.find((d) => d.iso >= iso);
      if (next) {
        dayRefs.current.get(next.iso)?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }
    },
    [agenda.days],
  );
  const scrollToToday = useCallback(() => scrollToDay(todayIso), [
    scrollToDay,
    todayIso,
  ]);

  // Week-strip state: which week is visible (Mon..Sun in most locales) and
  // which day is highlighted. Selecting a day scrolls the corresponding
  // section into view; arrow buttons advance the strip without changing
  // the selection unless the selected day falls off the visible range.
  const localeFirstDay = useMemo(() => firstWeekday(locale), [locale]);
  const [selectedIso, setSelectedIso] = useState(todayIso);
  const [weekStart, setWeekStart] = useState(() =>
    startOfWeek(today, localeFirstDay),
  );
  const shiftWeek = useCallback((deltaDays: number) => {
    setWeekStart((prev) => {
      const next = new Date(prev);
      next.setDate(prev.getDate() + deltaDays);
      return next;
    });
  }, []);
  const handleSelectDay = useCallback(
    (iso: string) => {
      setSelectedIso(iso);
      scrollToDay(iso);
    },
    [scrollToDay],
  );

  // dragOver fires repeatedly during a drag; track the day under the
  // pointer so the corresponding section can show the hover highlight.
  // (The section's own `isDropTarget` only fires when the section IS the
  // closest target; if the pointer is over a task inside it, the task
  // wins the collision and the section would otherwise look idle.)
  const [hoveredIso, setHoveredIso] = useState<string | null>(null);

  const resolveTargetIso = useCallback(
    (target: DragOverEvent["operation"]["target"]): string | null => {
      const targetData = target?.data as
        | { type?: string; iso?: string; task?: Task; group?: string }
        | undefined;
      if (!targetData) return null;
      if (targetData.type === "day" && targetData.iso) return targetData.iso;
      if (targetData.type === "task" && targetData.task?.dueDate) {
        const d = asDate(targetData.task.dueDate);
        if (d) return isoForDate(d);
      }
      if (targetData.group?.startsWith("calendar:day:")) {
        return targetData.group.slice("calendar:day:".length);
      }
      return null;
    },
    [],
  );

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      const iso = resolveTargetIso(event.operation.target);
      // Don't highlight the synthetic "overdue" bucket — it's drop-disabled.
      setHoveredIso(iso && iso !== "overdue" ? iso : null);
    },
    [resolveTargetIso],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setHoveredIso(null);
      if (event.canceled) return;
      const sourceData = event.operation.source?.data as
        | { type: string; task?: Task }
        | undefined;
      if (sourceData?.type !== "task" || !sourceData.task) return;

      const targetIso = resolveTargetIso(event.operation.target);
      if (!targetIso) return;

      const task = sourceData.task;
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

  // "Nothing scheduled" placeholder fires only when there are no tasks
  // in the window — every day is rendered, so we can't gate on day count.
  const hasAnything =
    agenda.overdue.length > 0 ||
    agenda.days.some((d) => d.tasks.length > 0);

  // Month/year label derived from the visible week (the week strip is
  // the user's anchor — when they shift the strip, the label follows).
  const monthLabel = useMemo(
    () =>
      interp(t("calendar.monthLabel"), {
        month: weekStart.toLocaleDateString(locale, { month: "long" }),
        year: weekStart.getFullYear(),
      }),
    [weekStart, locale, t],
  );

  const goToToday = useCallback(() => {
    setWeekStart(startOfWeek(today, localeFirstDay));
    setSelectedIso(todayIso);
    scrollToToday();
  }, [today, localeFirstDay, todayIso, scrollToToday]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-3 border-b border-border px-6 py-4">
        <h1 className="text-xl font-semibold">{t("calendar.title")}</h1>
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium">{monthLabel}</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={t("calendar.weekStrip.prev")}
              onClick={() => shiftWeek(-7)}
              className="flex h-8 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent/40 hover:text-foreground"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={goToToday}
            >
              {t("calendar.todayButton")}
            </Button>
            <button
              type="button"
              aria-label={t("calendar.weekStrip.next")}
              onClick={() => shiftWeek(7)}
              className="flex h-8 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent/40 hover:text-foreground"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
        <WeekStrip
          weekStart={weekStart}
          selectedIso={selectedIso}
          todayIso={todayIso}
          locale={locale}
          onSelect={handleSelectDay}
        />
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
          <DragDropProvider
            onDragOver={handleDragOver}
            onDragEnd={handleDragEnd}
          >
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
                  {agenda.overdue.map((task, i) => (
                    <SortableTaskItem
                      key={task.id}
                      task={task}
                      index={i}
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
                    isHovered={hoveredIso === bucket.iso}
                    registerRef={registerDayRef}
                  >
                    {bucket.tasks.map((task, i) => (
                      <SortableTaskItem
                        key={task.id}
                        task={task}
                        index={i}
                        group={group}
                      />
                    ))}
                    <QuickAddRow
                      iso={bucket.iso}
                      placeholder={t("calendar.quickAdd.placeholder")}
                      addLabel={t("calendar.quickAdd.add")}
                      cancelLabel={t("common.cancel")}
                    />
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
