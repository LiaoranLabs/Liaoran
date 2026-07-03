import {
  DAY_MS,
  POSITION_GAP,
  daysBetween,
  expandRecurrenceInRange,
  formatLocalDate,
  getPositionBetween,
  isOverdueEligibleTask,
  isTerminalStatus,
  overdueDropDueDate,
  startOfDay,
  type Task,
} from "@liaoran/shared";
import { CollisionPriority } from "@dnd-kit/abstract";
import {
  DragDropProvider,
  type DragEndEvent,
  type DragOverEvent,
  useDroppable,
} from "@dnd-kit/react";
import { move } from "@dnd-kit/helpers";
import {
  CalendarOff,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AutoLiaoranSubmitButton } from "@/components/auto-liaoran-submit-button";
import { TaskFilterToolbar } from "@/components/filters/task-filter-toolbar";
import {
  DND_PROVIDER_PLUGINS,
  DROP_TARGET_HIGHLIGHT,
} from "@/components/projects/dnd";
import { SortableTaskItem } from "@/components/sortable-task-item";
import { TaskDetailDialog } from "@/components/task-detail-dialog";
import { Button } from "@/components/ui/button";
import { InlineCalendar } from "@/components/ui/inline-calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useAutoLiaoran } from "@/hooks/use-auto-liaoran";
import { useProjects } from "@/hooks/use-projects";
import { useTaskFilters } from "@/hooks/use-task-filters";
import { useCreateTask, useTasks, useUpdateTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import {
  taskOrderPatch,
  taskOrderValue,
} from "@/lib/task-order";
import { taskOrderScope } from "@/lib/task-order-scopes";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/locales/schema";
import { useTaskOverridesStore } from "@/stores/task-overrides";

const INITIAL_WINDOW_DAYS = 60;
const WINDOW_STEP_DAYS = 60; // how many days each "load more" sentinel hit appends

const OVERDUE_GROUP = "calendar:overdue";
const SOMEDAY_GROUP = "calendar:someday";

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

function dateFromIso(iso: string): Date {
  const [y, m, d] = iso.split("-").map((p) => Number.parseInt(p, 10));
  return new Date(y, m - 1, d);
}

function dayDiff(a: Date, b: Date): number {
  return daysBetween(b, a);
}

function dayGroupId(iso: string): string {
  return `calendar:day:${iso}`;
}

function interp(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) =>
    k in vars ? String(vars[k]) : `{${k}}`,
  );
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

type DayPreview = { iso: string; tasks: Task[] };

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

// Within-day sort: priority+title baseline, then dynamic day-order overrides.
// Mirrors the synthetic-key approach in lib/task-order so dragged
// tasks land at their absolute position without snapping to the top.
function baselineSortDayTasks(tasks: Task[]): Task[] {
  return tasks.slice().sort((a, b) => {
    const dp = priorityRank(a.priority) - priorityRank(b.priority);
    if (dp !== 0) return dp;
    return a.title.localeCompare(b.title);
  });
}

function sortDayTasksByManualOrder(tasks: Task[], scope: string): Task[] {
  const baseline = baselineSortDayTasks(tasks);
  const keyed = baseline.map((task, idx) => ({
    task,
    key: taskOrderValue(task, scope) ?? (idx + 1) * POSITION_GAP,
  }));
  return keyed.sort((a, b) => a.key - b.key).map((k) => k.task);
}

// Stable per-task sort key (scoped value or baseline-derived synthetic).
// Used at drag-end to compute the new day-order value from visible neighbors.
function keyDayTasks(tasks: Task[], scope: string): Map<string, number> {
  const baseline = baselineSortDayTasks(tasks);
  const keyById = new Map<string, number>();
  baseline.forEach((task, idx) => {
    keyById.set(
      task.id,
      taskOrderValue(task, scope) ?? (idx + 1) * POSITION_GAP,
    );
  });
  return keyById;
}

function orderNumBetweenVisibleNeighbors(
  tasks: Task[],
  index: number,
  keyById: Map<string, number>,
): number {
  const before = tasks[index - 1];
  const after = tasks[index + 1];
  return getPositionBetween(
    before ? keyById.get(before.id) ?? null : null,
    after ? keyById.get(after.id) ?? null : null,
  );
}

function orderNumForExistingTaskPosition(
  tasks: Task[],
  taskId: string,
  orderScope: string,
): number | null {
  const taskIndex = tasks.findIndex((item) => item.id === taskId);
  if (taskIndex === -1) return null;
  return orderNumBetweenVisibleNeighbors(
    tasks,
    taskIndex,
    keyDayTasks(tasks, orderScope),
  );
}

function orderNumForInsertedTaskPosition(
  tasks: Task[],
  taskId: string,
  orderScope: string,
): number {
  const taskIndex = tasks.findIndex((item) => item.id === taskId);
  const resolvedIndex = taskIndex === -1 ? tasks.length : taskIndex;
  // Exclude the dragged task before keying: keyDayTasks assigns positional
  // fallback keys to unordered siblings, so its presence would shift their
  // baseline indices and skew the neighbor keys.
  const tasksWithoutDragged = tasks.filter((item) => item.id !== taskId);
  return orderNumBetweenVisibleNeighbors(
    tasks,
    resolvedIndex,
    keyDayTasks(tasksWithoutDragged, orderScope),
  );
}

function dueDateFromIso(iso: string): Date {
  const dueDate = dateFromIso(iso);
  dueDate.setHours(12, 0, 0, 0);
  return dueDate;
}

function buildCalendarDragGroups(agenda: AgendaModel): Record<string, Task[]> {
  const groups: Record<string, Task[]> = {
    [OVERDUE_GROUP]: agenda.overdue,
    [SOMEDAY_GROUP]: agenda.someday,
  };
  for (const day of agenda.days) {
    groups[dayGroupId(day.iso)] = day.tasks;
  }
  return groups;
}

function buildCrossDayReschedulePatch({
  agenda,
  currentIso,
  event,
  sourceGroup,
  targetIso,
  task,
}: {
  agenda: AgendaModel;
  currentIso: string | null;
  event: DragEndEvent;
  sourceGroup?: string;
  targetIso: string;
  task: Task;
}): { dueDate: Date } & Pick<Task, "orderNums"> {
  const dueDate = dueDateFromIso(targetIso);
  const sourceGroupId =
    sourceGroup ?? (currentIso ? dayGroupId(currentIso) : SOMEDAY_GROUP);
  const targetGroupId = dayGroupId(targetIso);
  const groups = buildCalendarDragGroups(agenda);
  if (!groups[sourceGroupId]) groups[sourceGroupId] = [];
  if (!groups[targetGroupId]) groups[targetGroupId] = [];
  const movedGroups = move(groups, event) as Record<string, Task[]>;
  const orderScope = taskOrderScope.calendarDay(targetIso);
  const orderNum = orderNumForInsertedTaskPosition(
    movedGroups[targetGroupId] ?? [],
    task.id,
    orderScope,
  );
  return {
    dueDate,
    ...taskOrderPatch(task, orderScope, orderNum),
  };
}

function pushTaskIntoDay(
  byIso: Map<string, Task[]>,
  date: Date,
  task: Task,
) {
  const iso = isoForDate(date);
  const bucket = byIso.get(iso);
  if (bucket) bucket.push(task);
  else byIso.set(iso, [task]);
}

interface AgendaModel {
  overdue: Task[];
  days: DayBucket[];
  /** Parking-lot someday tasks with no due date set.
   *  Someday tasks WITH a due date get slotted into the day buckets;
   *  the date means "revisit on" while the task remains parked. */
  someday: Task[];
}

function buildAgenda(tasks: Task[], now: Date, windowDays: number): AgendaModel {
  const today = startOfDay(now);
  const todayMs = today.getTime();
  const horizonMs = todayMs + windowDays * DAY_MS;

  const overdue: Task[] = [];
  const byIso = new Map<string, Task[]>();
  const someday: Task[] = [];

  const horizon = new Date(horizonMs);
  for (const task of tasks) {
    if (task.status === "someday") {
      const due = asDate(task.dueDate);
      if (!due) {
        someday.push(task);
        continue;
      }
      const dueDay = startOfDay(due).getTime();
      const instance: Task = { ...task, dueDate: due };
      if (dueDay < todayMs) {
        if (isOverdueEligibleTask(instance)) overdue.push(instance);
        continue;
      }
      if (dueDay > horizonMs) {
        someday.push(task);
        continue;
      }
      const iso = isoForDate(due);
      const bucket = byIso.get(iso);
      if (bucket) bucket.push(instance);
      else byIso.set(iso, [instance]);
      continue;
    }
    const due = asDate(task.dueDate);
    if (!due) continue;

    // Recurring tasks project across the visible window: a daily task
    // due May 15 appears on May 15, 16, 17, … Each projection wears the
    // master task's id (same row) but a synthesized dueDate so the
    // kanban-card / drag flows treat them as that day's instance.
    // Only the master's actual dueDate ever lands in `overdue` —
    // projecting past instances back into overdue would flood the
    // bucket with synthetic stale rows the user can't act on.
    const occurrences = isTerminalStatus(task.status)
      ? [due]
      : task.recurrence
      ? expandRecurrenceInRange(
          task.recurrence,
          due,
          horizon,
          // Cap must span the whole visible window (due → horizon); the
          // default 90 silently drops daily recurring tasks once infinite
          // scroll pushes the horizon past ~90 days (sooner when the master
          // due date is in the past and eats into the budget). Still bounded
          // — the horizon is finite — and never below the original 90.
          Math.max(
            90,
            Math.ceil((horizonMs - startOfDay(due).getTime()) / DAY_MS) + 2,
          ),
        )
      : [due];

    for (const occurrence of occurrences) {
      const dueDay = startOfDay(occurrence).getTime();
      const isMaster = occurrence.getTime() === due.getTime();
      if (dueDay < todayMs) {
        if (isMaster) {
          if (isOverdueEligibleTask(task)) overdue.push(task);
          else pushTaskIntoDay(byIso, due, task);
        }
        continue;
      }
      if (dueDay > horizonMs) continue;
      const iso = isoForDate(occurrence);
      const instance: Task = isMaster
        ? task
        : { ...task, dueDate: occurrence };
      const bucket = byIso.get(iso);
      if (bucket) bucket.push(instance);
      else byIso.set(iso, [instance]);
    }
    // Tasks beyond the current horizon are not bucketed — they'll be
    // picked up when infinite scroll extends `windowDays` and
    // buildAgenda re-runs with a larger horizon.
  }

  // Sort overdue oldest-first so the most-rotten items rise to the top.
  overdue.sort(
    (a, b) => +new Date(a.dueDate ?? 0) - +new Date(b.dueDate ?? 0),
  );

  // Emit a bucket for EVERY day in the window so users can plan into
  // empty days (Todoist-style "Upcoming"). The empty-section render
  // still gets a quick-add footer + acts as a drop target.
  const days: DayBucket[] = [];
  const pastIsos = Array.from(byIso.keys())
    .filter((iso) => startOfDay(dateFromIso(iso)).getTime() < todayMs)
    .sort();
  for (const iso of pastIsos) {
    const date = dateFromIso(iso);
    days.push({
      iso,
      date,
      tasks: sortDayTasksByManualOrder(
        byIso.get(iso) ?? [],
        taskOrderScope.calendarDay(iso),
      ),
    });
  }
  for (let i = 0; i < windowDays; i++) {
    const d = new Date(todayMs + i * DAY_MS);
    const iso = isoForDate(d);
    const taskList = byIso.get(iso) ?? [];
    days.push({
      iso,
      date: d,
      tasks: sortDayTasksByManualOrder(
        taskList,
        taskOrderScope.calendarDay(iso),
      ),
    });
  }

  // Stable order so the parking lot doesn't reshuffle on every
  // unrelated edit. Newest first — recently parked items rise to the
  // top where they're easier to fish back out.
  someday.sort(
    (a, b) => +new Date(b.createdAt ?? 0) - +new Date(a.createdAt ?? 0),
  );

  return { overdue, days, someday };
}

function formatDayHeader(
  _date: Date,
  iso: string,
  _todayIso: string,
  _tomorrowIso: string,
  _t: (k: TranslationKey) => string,
  _locale?: string,
): string {
  return iso;
}

interface DayDropZoneProps {
  iso: string;
  group: string;
  count: number;
  children: React.ReactNode;
  /** Fixed date header line, e.g. "2026-05-20". */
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
  const hasTasks = count > 0;
  // No card chrome — flat date header + tasks. Hover/drag-target
  // surfaces with a subtle tinted background rectangle around the
  // body so the drop region is still legible, but nothing rendered
  // here looks like a 60-cell grid.
  return (
    <section
      ref={captureRefs}
      className={cn(
        "rounded-md transition-colors",
        highlighted && DROP_TARGET_HIGHLIGHT,
      )}
    >
      <header className="flex items-center justify-between gap-3 px-1 py-1.5">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2
            className={cn(
              "text-xs font-medium uppercase tracking-wide",
              isToday
                ? "text-foreground"
                : dropDisabled
                ? "text-warning-foreground"
                : "text-muted-foreground",
            )}
          >
            {heading}
          </h2>
          {hasTasks && (
            <span className="text-xs text-muted-foreground/70">
              {countLabel}
            </span>
          )}
        </div>
        {subHeading && (
          <span className="shrink-0 text-xs text-muted-foreground/70">
            {subHeading}
          </span>
        )}
      </header>
      <div
        className={cn(
          "px-1",
          // Reserve a thin drop target on empty days; with-tasks days
          // grow naturally from their content.
          !dropDisabled && !hasTasks && "min-h-10",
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
                ? "bg-accent/60 text-foreground"
                : isToday
                ? "text-foreground hover:bg-accent/40"
                : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
            )}
          >
            <span className="text-[10px] uppercase tracking-wide">
              {weekdayFmt.format(date)}
            </span>
            <span className="text-sm font-medium">{date.getDate()}</span>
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
  const autoLiaoranQueue = useAutoLiaoran();
  const [autoLiaoran, setAutoLiaoran] = useState(false);
  const createTask = useCreateTask();

  async function maybeQueueAutoLiaoran(taskId: string) {
    if (!autoLiaoran) return;
    try {
      await autoLiaoranQueue.mutateAsync(taskId);
    } catch {
      // Non-blocking: the hook already shows localized failure copy.
    }
  }

  async function submit() {
    const title = draft.trim();
    if (!title) return;
    const task = await createTask.mutateAsync({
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
    if (task?.id) await maybeQueueAutoLiaoran(task.id);
    setDraft("");
    setAutoLiaoran(false);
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
            setAutoLiaoran(false);
            setOpen(false);
          }
        }}
        placeholder={placeholder}
        className="h-8 rounded-md border border-border bg-background px-2 text-sm focus:outline-none focus:ring-1 focus:ring-primary"
      />
      <div className="flex gap-2">
        <AutoLiaoranSubmitButton
          label={addLabel}
          pressed={autoLiaoran}
          onPressedChange={setAutoLiaoran}
          onClick={() => void submit()}
          disabled={
            !draft.trim() || createTask.isPending || autoLiaoranQueue.isPending
          }
        />
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setDraft("");
            setAutoLiaoran(false);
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
  const { data: tasks = [], isLoading } = useTasks({ includeArchived: true });
  const { data: projects = [] } = useProjects();
  const filters = useTaskFilters({ tasks, projects });
  const updateTask = useUpdateTask();
  const setTaskOverride = useTaskOverridesStore((s) => s.setPatch);
  const clearTaskOverride = useTaskOverridesStore((s) => s.clear);

  const [now, setNow] = useState(() => new Date());
  // Tick every minute but only re-render when the calendar day actually rolls
  // over: `now` feeds startOfDay() only, so refreshing it mid-day would
  // rebuild the whole agenda and re-render every visible row for nothing.
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow((prev) =>
        startOfDay(prev).getTime() === startOfDay(new Date()).getTime()
          ? prev
          : new Date(),
      );
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Forward horizon extends on demand: the sentinel at the bottom of
  // the day list fires an IntersectionObserver that bumps this by
  // WINDOW_STEP_DAYS, buildAgenda re-runs, and React appends the new
  // day buckets. Existing buckets keep their refs because they're
  // keyed by iso.
  const [windowDays, setWindowDays] = useState(INITIAL_WINDOW_DAYS);
  const agenda = useMemo(
    () => buildAgenda(filters.filtered, now, windowDays),
    [filters.filtered, now, windowDays],
  );
  // Per-group task record for move()/preview; memoized so it isn't rebuilt on
  // every pointer move during a drag.
  const dragGroups = useMemo(() => buildCalendarDragGroups(agenda), [agenda]);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const today = startOfDay(now);
  const todayIso = isoForDate(today);
  const tomorrowIso = isoForDate(new Date(today.getTime() + DAY_MS));

  // Collect day-section refs so the "Today" button can scroll us back
  // and the IntersectionObserver below can sync the week strip to the
  // current scroll position.
  const dayRefs = useRef<Map<string, HTMLElement>>(new Map());
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const registerDayRef = useCallback((iso: string, el: HTMLElement | null) => {
    const prev = dayRefs.current.get(iso);
    if (prev && observerRef.current) observerRef.current.unobserve(prev);
    if (el) {
      el.dataset.iso = iso;
      dayRefs.current.set(iso, el);
      observerRef.current?.observe(el);
    } else {
      dayRefs.current.delete(iso);
    }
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
      // Slide the week strip to the picked day's week so the strip
      // visibly contains the highlighted cell. Otherwise picking a day
      // outside the visible week from the month popover leaves the
      // selected day off-strip.
      const [y, m, d] = iso
        .split("-")
        .map((p) => Number.parseInt(p, 10));
      const picked = new Date(y, m - 1, d);
      setWeekStart((prev) => {
        const next = startOfWeek(picked, localeFirstDay);
        return isoForDate(prev) === isoForDate(next) ? prev : next;
      });
      scrollToDay(iso);
    },
    [localeFirstDay, scrollToDay],
  );

  const [monthPickerOpen, setMonthPickerOpen] = useState(false);

  // Sync week strip + selected day to whatever is scrolled into view.
  // We observe each day section against the scroll container and pick
  // the topmost intersecting one — its iso becomes the new "current"
  // day, and the strip slides to that week if it's not already there.
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .map((e) => ({
            iso: (e.target as HTMLElement).dataset.iso ?? "",
            top: e.boundingClientRect.top,
          }))
          .filter((v) => v.iso);
        if (visible.length === 0) return;
        visible.sort((a, b) => a.top - b.top);
        const topmost = visible[0].iso;
        setSelectedIso(topmost);
        setWeekStart((prev) => {
          const next = startOfWeek(
            new Date(
              ...(topmost.split("-").map((p, i) => (i === 1 ? +p - 1 : +p)) as [
                number,
                number,
                number,
              ]),
            ),
            localeFirstDay,
          );
          return isoForDate(prev) === isoForDate(next) ? prev : next;
        });
      },
      {
        root,
        // Bias to the top of the scroll viewport — fire while the
        // section header is within the top ~30% so the strip syncs
        // to "whatever you're currently looking at the top of".
        rootMargin: "0px 0px -70% 0px",
        threshold: 0,
      },
    );
    observerRef.current = observer;
    for (const el of dayRefs.current.values()) observer.observe(el);
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [localeFirstDay]);

  // Infinite-scroll forward: a sentinel sits below the last day bucket
  // and triggers a horizon extension whenever it crosses into the
  // viewport. The 200px rootMargin pre-loads the next slab before the
  // sentinel is fully on-screen so scrolling stays smooth.
  useEffect(() => {
    const root = scrollContainerRef.current;
    const sentinel = loadMoreRef.current;
    if (!root || !sentinel) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        // Single-shot per horizon extension. The effect re-runs when
        // windowDays changes, so a fresh observer attaches to the
        // newly-pushed-down sentinel; without disconnecting here, the
        // observer can fire several times before React commits the
        // state and we'd over-extend by 2-3 slabs at once.
        io.disconnect();
        setWindowDays((n) => n + WINDOW_STEP_DAYS);
      },
      { root, rootMargin: "0px 0px 200px 0px", threshold: 0 },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [windowDays]);

  // dragOver fires repeatedly during a drag; track the day under the
  // pointer so the corresponding section can show the hover highlight.
  // (The section's own `isDropTarget` only fires when the section IS the
  // closest target; if the pointer is over a task inside it, the task
  // wins the collision and the section would otherwise look idle.)
  const [hoveredIso, setHoveredIso] = useState<string | null>(null);

  // Within-day reorder preview. Cross-day drops use a task override instead
  // so the row moves straight to its new date while the mutation settles.
  const [dayPreview, setDayPreview] = useState<DayPreview | null>(null);
  const pendingReorderRef = useRef<{
    taskId: string;
    orderScope: string;
    orderNum: number;
  } | null>(null);

  const resolveTargetIso = useCallback(
    (target: DragOverEvent["operation"]["target"]): string | null => {
      const targetData = target?.data as
        | { type?: string; iso?: string; task?: Task; group?: string }
        | undefined;
      if (!targetData) return null;
      if (targetData.type === "day" && targetData.iso) return targetData.iso;
      // An overdue card carries the overdue group; resolve it to the section,
      // not to the card's own (past) due date.
      if (targetData.group === OVERDUE_GROUP) return "overdue";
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
      setHoveredIso(iso);

      const sd = event.operation.source?.data as
        | { type?: string; task?: Task }
        | undefined;
      const source = sd?.task;
      if (!source || !iso) {
        setDayPreview(null);
        return;
      }
      if (iso === "overdue") {
        // Overdue is date-ordered; preview the moved order so the drop position
        // is visible. The drop encodes it as a positioned past due date.
        const moved = move(dragGroups, event) as Record<string, Task[]>;
        setDayPreview({ iso: "overdue", tasks: moved[OVERDUE_GROUP] ?? [] });
        return;
      }
      const sourceIso = source.dueDate
        ? isoForDate(asDate(source.dueDate)!)
        : null;
      // Only preview when reordering inside the source's own day.
      // Cross-day position is applied on drop via the task override.
      if (sourceIso !== iso) {
        setDayPreview(null);
        return;
      }
      const bucket = agenda.days.find((d) => d.iso === iso);
      if (!bucket) {
        setDayPreview(null);
        return;
      }
      const base =
        dayPreview?.iso === iso ? dayPreview.tasks : bucket.tasks;
      const next = move(base, event) as Task[];
      setDayPreview({ iso, tasks: next });
    },
    [resolveTargetIso, agenda, dragGroups, dayPreview],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setHoveredIso(null);
      if (event.canceled) {
        setDayPreview(null);
        return;
      }
      const sourceData = event.operation.source?.data as
        | { type: string; task?: Task; group?: string }
        | undefined;
      if (sourceData?.type !== "task" || !sourceData.task) {
        setDayPreview(null);
        return;
      }

      const targetIso = resolveTargetIso(event.operation.target);
      if (!targetIso) {
        setDayPreview(null);
        return;
      }

      const task = sourceData.task;
      if (targetIso === "overdue") {
        // Encode the drop position in the date-ordered Overdue section as a
        // positioned past due date (mirrors the mobile Calendar overdue).
        setDayPreview(null);
        const moved = move(dragGroups, event) as Record<string, Task[]>;
        const dueDate = overdueDropDueDate(moved[OVERDUE_GROUP] ?? [], task.id);
        setTaskOverride(task.id, { dueDate });
        updateTask.mutate(
          { taskId: task.id, dueDate },
          {
            onSuccess: () => {
              clearTaskOverride(task.id);
              toast.success(
                interp(t("calendar.reschedule.toast"), {
                  date: formatLocalDate(dueDate),
                }),
              );
            },
            onError: () => {
              clearTaskOverride(task.id);
              toast.error(t("calendar.reschedule.error"));
            },
          },
        );
        return;
      }
      const currentIso = task.dueDate ? isoForDate(asDate(task.dueDate)!) : null;

      // Same-day → reorder this date's dynamic order scope. Compute the new
      // value from preview neighbors' stable keys so unordered siblings don't
      // snap the dragged task to the top.
      if (currentIso === targetIso) {
        const preview =
          dayPreview?.iso === currentIso ? dayPreview.tasks : null;
        if (!preview) {
          setDayPreview(null);
          return;
        }
        const orderScope = taskOrderScope.calendarDay(targetIso);
        const orderNum = orderNumForExistingTaskPosition(
          preview,
          task.id,
          orderScope,
        );
        if (orderNum == null) {
          setDayPreview(null);
          return;
        }
        if (orderNum === taskOrderValue(task, orderScope)) {
          setDayPreview(null);
          return;
        }
        // Hold the preview until the live data reflects the new scoped order
        // — the useEffect below clears it. Same anti-flicker pattern as
        // the filter list view.
        pendingReorderRef.current = {
          taskId: task.id,
          orderScope,
          orderNum,
        };
        updateTask.mutate({
          taskId: task.id,
          ...taskOrderPatch(task, orderScope, orderNum),
        });
        return;
      }

      // Cross-day -> reschedule. Someday tasks keep their status; dueDate
      // means "revisit on" for that status.
      setDayPreview(null);
      const patch = buildCrossDayReschedulePatch({
        agenda,
        currentIso,
        event,
        sourceGroup: sourceData.group,
        targetIso,
        task,
      });
      const { dueDate } = patch;
      setTaskOverride(task.id, patch);
      updateTask.mutate({ taskId: task.id, ...patch }, {
        onSuccess: () => {
          clearTaskOverride(task.id);
          const niceDate = formatLocalDate(dueDate);
          toast.success(
            interp(t("calendar.reschedule.toast"), { date: niceDate }),
          );
        },
        onError: () => {
          clearTaskOverride(task.id);
          toast.error(t("calendar.reschedule.error"));
        },
      });
    },
    [
      agenda,
      dragGroups,
      clearTaskOverride,
      dayPreview,
      resolveTargetIso,
      setTaskOverride,
      t,
      updateTask,
    ],
  );

  // Drop the day preview once the optimistic scoped order lands in `tasks`.
  // Without this hold, clearing preview on drop renders the pre-mutation
  // order for one frame before the live query catches up.
  useEffect(() => {
    const pending = pendingReorderRef.current;
    if (!pending) return;
    const task = tasks.find((tt) => tt.id === pending.taskId);
    if (task && taskOrderValue(task, pending.orderScope) === pending.orderNum) {
      pendingReorderRef.current = null;
      setDayPreview(null);
    }
  }, [tasks]);

  // "Nothing scheduled" placeholder fires only when there are no tasks
  // in the window — every day is rendered, so we can't gate on day count.
  const hasAnything =
    agenda.overdue.length > 0 ||
    agenda.days.some((d) => d.tasks.length > 0) ||
    agenda.someday.length > 0;

  // Month label derived from the visible week (the week strip is
  // the user's anchor — when they shift the strip, the label follows).
  const monthLabel = useMemo(
    () => formatLocalDate(weekStart).slice(0, 7),
    [weekStart],
  );

  const goToToday = useCallback(() => {
    setWeekStart(startOfWeek(today, localeFirstDay));
    setSelectedIso(todayIso);
    scrollToToday();
  }, [today, localeFirstDay, todayIso, scrollToToday]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-3 border-b border-border px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="shrink-0 text-xl font-semibold">
              {t("calendar.title")}
            </h1>
            <Popover open={monthPickerOpen} onOpenChange={setMonthPickerOpen}>
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    className="inline-flex min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-sm font-medium hover:bg-accent/40"
                  />
                }
              >
                <span className="truncate">{monthLabel}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </PopoverTrigger>
              <PopoverContent align="start" className="w-72">
                <InlineCalendar
                  value={
                    selectedIso ? new Date(`${selectedIso}T00:00:00`) : null
                  }
                  onChange={(next) => {
                    if (!next) return;
                    const iso = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
                    handleSelectDay(iso);
                    setMonthPickerOpen(false);
                  }}
                  todayLabel={t("calendar.todayButton")}
                  clearLabel={t("common.cancel")}
                />
              </PopoverContent>
            </Popover>
          </div>
          <TaskFilterToolbar
            user={filters.user}
            setSearch={filters.setSearch}
            setStatuses={filters.setStatuses}
            setPriorities={filters.setPriorities}
            setProjectIds={filters.setProjectIds}
            isFiltered={filters.isFiltered}
            onClearAll={filters.clearAll}
            projects={projects}
            className="min-w-80 flex-1 border-0 px-0 py-0"
          />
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

      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-6 py-4">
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
            plugins={DND_PROVIDER_PLUGINS}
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
                  isHovered={hoveredIso === "overdue"}
                >
                  {(dayPreview?.iso === "overdue"
                    ? dayPreview.tasks
                    : agenda.overdue
                  ).map((task, i) => (
                    <SortableTaskItem
                      key={task.id}
                      task={task}
                      index={i}
                      group={OVERDUE_GROUP}
                    />
                  ))}
                </DayDropZone>
              )}

              {agenda.someday.length > 0 && (
                <DayDropZone
                  iso="someday"
                  group={SOMEDAY_GROUP}
                  count={agenda.someday.length}
                  heading={t("calendar.section.someday")}
                  subHeading={t("calendar.section.someday.body")}
                  dropDisabled
                >
                  {agenda.someday.map((task, i) => (
                    <SortableTaskItem
                      key={task.id}
                      task={task}
                      index={i}
                      group={SOMEDAY_GROUP}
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
                    ? formatLocalDate(bucket.date)
                    : distance > 0
                    ? `+${distance}d`
                    : undefined;
                const dayTasks =
                  dayPreview?.iso === bucket.iso
                    ? dayPreview.tasks
                    : bucket.tasks;
                return (
                  <DayDropZone
                    key={bucket.iso}
                    iso={bucket.iso}
                    group={group}
                    count={dayTasks.length}
                    heading={heading}
                    subHeading={subHeading}
                    isToday={isToday}
                    isHovered={hoveredIso === bucket.iso}
                    registerRef={registerDayRef}
                  >
                    {dayTasks.map((task, i) => (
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
              <div
                ref={loadMoreRef}
                aria-hidden="true"
                className="h-1 w-full"
              />
            </div>
          </DragDropProvider>
        )}
      </div>
      <TaskDetailDialog />
    </div>
  );
}
