import {
  pinAwaitingReview,
  taskCalendarDate,
  recurringSchedulePatch,
  calendarOverdueDropPatch,
  sortTasksByManualOrder,
  DAY_MS,
  POSITION_GAP,
  daysBetween,
  expandRecurrenceInRange,
  formatLocalDate,
  getPositionBetween,
  isOverdueEligibleTask,
  isTerminalStatus,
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
import { TaskFilterToolbar } from "@/components/filters/task-filter-toolbar";
import {
  DND_PROVIDER_PLUGINS,
  DROP_TARGET_HIGHLIGHT,
} from "@/components/projects/dnd";
import { SortableTaskItem } from "@/components/sortable-task-item";
import { Button } from "@/components/ui/button";
import { InlineCalendar } from "@/components/ui/inline-calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useProjects } from "@/hooks/use-projects";
import { useTaskFilters } from "@/hooks/use-task-filters";
import { useCreateTask, useTasks, useUpdateTask } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { taskOrderPatch, taskOrderValue } from "@/lib/task-order";
import { taskOrderScope } from "@/lib/task-order-scopes";
import { cn } from "@/lib/utils";
import {
  calendarDropTargetIso,
  calendarReschedulePatch,
  type CalendarDropTarget,
} from "@/lib/calendar-drag";
import type { TranslationKey } from "@/locales/schema";
import { useTaskOverridesStore } from "@/stores/task-overrides";

const INITIAL_WINDOW_DAYS = 60;
const WINDOW_STEP_DAYS = 60;

const OVERDUE_GROUP = "calendar:overdue";
const SOMEDAY_GROUP = "calendar:someday";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function firstWeekday(locale?: string): number {
  try {
    const wi = new Intl.Locale(locale ?? "en") as unknown as {
      weekInfo?: { firstDay?: number };
      getWeekInfo?: () => { firstDay: number };
    };
    const info = wi.getWeekInfo?.() ?? wi.weekInfo;
    if (info?.firstDay != null) return info.firstDay;
  } catch {}
  return 1;
}

function startOfWeek(d: Date, firstDay: number): Date {
  const out = startOfDay(d);
  const dow = out.getDay() === 0 ? 7 : out.getDay();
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

function interp(
  template: string,
  vars: Record<string, string | number>,
): string {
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
  return pinAwaitingReview(
    keyed.sort((a, b) => a.key - b.key).map((k) => k.task),
  );
}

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
    before ? (keyById.get(before.id) ?? null) : null,
    after ? (keyById.get(after.id) ?? null) : null,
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
}): Partial<Task> & { dueDate: Date } {
  const schedule = calendarReschedulePatch(task, targetIso);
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
    ...schedule,
    ...taskOrderPatch(task, orderScope, orderNum),
  };
}

function pushTaskIntoDay(byIso: Map<string, Task[]>, date: Date, task: Task) {
  const iso = isoForDate(taskCalendarDate({ ...task, dueDate: date })!);
  const bucket = byIso.get(iso);
  if (bucket) bucket.push(task);
  else byIso.set(iso, [task]);
}

interface AgendaModel {
  overdue: Task[];
  days: DayBucket[];

  someday: Task[];
}

function buildAgenda(
  tasks: Task[],
  now: Date,
  windowDays: number,
): AgendaModel {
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
      const dueDay = startOfDay(
        taskCalendarDate({ ...task, dueDate: due })!,
      ).getTime();
      const instance: Task = { ...task, dueDate: due };
      if (dueDay < todayMs) {
        if (isOverdueEligibleTask(instance)) overdue.push(instance);
        continue;
      }
      if (dueDay > horizonMs) {
        someday.push(task);
        continue;
      }
      const iso = isoForDate(taskCalendarDate({ ...task, dueDate: due })!);
      const bucket = byIso.get(iso);
      if (bucket) bucket.push(instance);
      else byIso.set(iso, [instance]);
      continue;
    }
    const due = asDate(task.dueDate);
    if (!due) continue;

    const occurrences = isTerminalStatus(task.status)
      ? [due]
      : task.recurrence
        ? expandRecurrenceInRange(
            task.recurrence,
            due,
            horizon,

            Math.max(
              90,
              Math.ceil((horizonMs - startOfDay(due).getTime()) / DAY_MS) + 2,
            ),
            task,
          )
        : [due];

    for (const occurrence of occurrences) {
      const instance: Task = {
        ...task,
        ...recurringSchedulePatch(task, occurrence),
      };
      const calendarDate = taskCalendarDate(instance)!;
      const dueDay = startOfDay(calendarDate).getTime();
      const isMaster = occurrence.getTime() === due.getTime();
      if (dueDay < todayMs) {
        if (isMaster) {
          if (isOverdueEligibleTask(task)) overdue.push(task);
          else pushTaskIntoDay(byIso, due, task);
        }
        continue;
      }
      if (dueDay > horizonMs) continue;
      const iso = isoForDate(calendarDate);
      const bucket = byIso.get(iso);
      if (bucket) bucket.push(instance);
      else byIso.set(iso, [instance]);
    }
  }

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

  someday.sort(
    (a, b) => +new Date(b.createdAt ?? 0) - +new Date(a.createdAt ?? 0),
  );

  return {
    overdue: sortTasksByManualOrder(overdue, taskOrderScope.calendarOverdue()),
    days,
    someday: pinAwaitingReview(someday),
  };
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

  heading: string;

  subHeading?: string;
  isToday?: boolean;

  dropDisabled?: boolean;

  isHovered?: boolean;
  registerRef?: (iso: string, el: HTMLElement | null) => void;
}

function dayHeadingColor(
  iso: string,
  isToday?: boolean,
  dropDisabled?: boolean,
) {
  if (iso === "overdue") return "text-danger-foreground";
  if (isToday) return "text-primary";
  return dropDisabled ? "text-warning-foreground" : "text-muted-foreground";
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

  return (
    <section
      ref={captureRefs}
      className={cn(
        "task-sheet calendar-day rounded-2xl transition-colors",
        isToday && "border-primary/35",
        highlighted && DROP_TARGET_HIGHLIGHT,
      )}
    >
      <header
        className={cn(
          "flex min-h-10.5 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-t-2xl border-b border-hairline px-5 py-2.5",
          isToday && "bg-accent/60",
        )}
      >
        <div className="flex items-baseline gap-2 min-w-0">
          <h2
            className={cn(
              "text-sm font-semibold",
              dayHeadingColor(iso, isToday, dropDisabled),
            )}
          >
            {heading}
          </h2>
          {isToday && (
            <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground">
              {t("common.today")}
            </span>
          )}
          {hasTasks && (
            <span className="text-xs text-muted-foreground">{countLabel}</span>
          )}
        </div>
        {subHeading && (
          <span className="text-xs text-muted-foreground">{subHeading}</span>
        )}
      </header>
      <div
        className={cn(
          "flex flex-col",
          !dropDisabled && !hasTasks && "min-h-10",
        )}
      >
        {children}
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
    <div
      role="grid"
      tabIndex={-1}
      className="grid grid-cols-7 gap-0.5 rounded-2xl border border-hairline bg-card p-1 shadow-xs"
    >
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
            aria-current={isToday ? "date" : undefined}
            onClick={() => onSelect(iso)}
            className={cn(
              "flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl text-xs transition-colors",
              isSelected
                ? "bg-accent text-accent-foreground"
                : isToday
                  ? "text-primary hover:bg-accent/40"
                  : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
            )}
          >
            <span className="text-[11px] uppercase tracking-wide">
              {weekdayFmt.format(date)}
            </span>
            <span
              className={cn(
                "flex size-7 items-center justify-center rounded-full text-[15px] font-medium",
                isToday && "bg-primary font-semibold text-primary-foreground",
              )}
            >
              {date.getDate()}
            </span>
          </button>
        );
      })}
    </div>
  );
}

interface QuickAddRowProps {
  iso: string;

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
    const task = await createTask.mutateAsync({
      title,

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
        className="flex min-h-9.5 items-center gap-1.5 rounded-b-2xl px-6 py-1.5 text-[13px] text-accent-foreground hover:bg-accent/40"
      >
        <span className="text-base leading-none">+</span>
        {addLabel}
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-2 px-5 py-3">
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
          onClick={() => void submit()}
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
  const { data: tasks = [], isLoading } = useTasks({ includeArchived: true });
  const { data: projects = [] } = useProjects();
  const filters = useTaskFilters({
    pageKey: "calendar",
    tasks,
    defaults: { owner: "mine" },
  });
  const updateTask = useUpdateTask();
  const setTaskOverride = useTaskOverridesStore((s) => s.setPatch);
  const clearTaskOverride = useTaskOverridesStore((s) => s.clear);

  const [now, setNow] = useState(() => new Date());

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

  const [windowDays, setWindowDays] = useState(INITIAL_WINDOW_DAYS);
  const agenda = useMemo(
    () => buildAgenda(filters.filtered, now, windowDays),
    [filters.filtered, now, windowDays],
  );

  const dragGroups = useMemo(() => buildCalendarDragGroups(agenda), [agenda]);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const today = startOfDay(now);
  const todayIso = isoForDate(today);
  const tomorrowIso = isoForDate(new Date(today.getTime() + DAY_MS));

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
  const scrollToToday = useCallback(
    () => scrollToDay(todayIso),
    [scrollToDay, todayIso],
  );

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

      const [y, m, d] = iso.split("-").map((p) => Number.parseInt(p, 10));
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

  useEffect(() => {
    const root = scrollContainerRef.current;
    const sentinel = loadMoreRef.current;
    if (!root || !sentinel) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;

        io.disconnect();
        setWindowDays((n) => n + WINDOW_STEP_DAYS);
      },
      { root, rootMargin: "0px 0px 200px 0px", threshold: 0 },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [windowDays]);

  const [hoveredIso, setHoveredIso] = useState<string | null>(null);

  const [dayPreview, setDayPreview] = useState<DayPreview | null>(null);
  const pendingReorderRef = useRef<{
    taskId: string;
    orderScope: string;
    orderNum: number;
  } | null>(null);

  const resolveTargetIso = useCallback(
    (target: DragOverEvent["operation"]["target"]): string | null => {
      const targetData = target?.data as CalendarDropTarget | undefined;
      return calendarDropTargetIso(targetData);
    },
    [],
  );

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      const iso = resolveTargetIso(event.operation.target);
      setHoveredIso(iso);

      const sd = event.operation.source?.data as
        { type?: string; task?: Task } | undefined;
      const source = sd?.task;
      if (!source || !iso) {
        setDayPreview(null);
        return;
      }
      if (iso === "overdue") {
        const moved = move(dragGroups, event) as Record<string, Task[]>;
        setDayPreview({ iso: "overdue", tasks: moved[OVERDUE_GROUP] ?? [] });
        return;
      }
      const sourceIso = source.dueDate
        ? isoForDate(taskCalendarDate(source)!)
        : null;

      if (sourceIso !== iso) {
        setDayPreview(null);
        return;
      }
      const bucket = agenda.days.find((d) => d.iso === iso);
      if (!bucket) {
        setDayPreview(null);
        return;
      }
      const base = dayPreview?.iso === iso ? dayPreview.tasks : bucket.tasks;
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
        { type: string; task?: Task; group?: string } | undefined;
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
        setDayPreview(null);
        const moved = move(dragGroups, event) as Record<string, Task[]>;
        const patch = calendarOverdueDropPatch(
          task,
          moved[OVERDUE_GROUP] ?? [],
        );
        if (!patch) return;
        setTaskOverride(task.id, patch);
        updateTask.mutate(
          { taskId: task.id, ...patch },
          {
            onSuccess: () => {
              clearTaskOverride(task.id);
              if (patch.dueDate)
                toast.success(
                  interp(t("calendar.reschedule.toast"), {
                    date: formatLocalDate(
                      taskCalendarDate({ ...task, ...patch })!,
                    ),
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
      const currentIso = task.dueDate
        ? isoForDate(taskCalendarDate(task)!)
        : null;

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
      updateTask.mutate(
        { taskId: task.id, ...patch },
        {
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
        },
      );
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

  useEffect(() => {
    const pending = pendingReorderRef.current;
    if (!pending) return;
    const task = tasks.find((tt) => tt.id === pending.taskId);
    if (task && taskOrderValue(task, pending.orderScope) === pending.orderNum) {
      pendingReorderRef.current = null;
      setDayPreview(null);
    }
  }, [tasks]);

  const hasAnything =
    agenda.overdue.length > 0 ||
    agenda.days.some((d) => d.tasks.length > 0) ||
    agenda.someday.length > 0;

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
    <div className="task-page">
      <div className="flex flex-col gap-3.5 px-(--page-pad) pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="task-page-title ink-underline shrink-0">
              {t("calendar.title")}
            </h1>
            <Popover open={monthPickerOpen} onOpenChange={setMonthPickerOpen}>
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    className="inline-flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-0.5 font-medium text-accent-foreground hover:bg-accent/40"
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
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={t("calendar.weekStrip.prev")}
              onClick={() => shiftWeek(-7)}
              className="flex size-9 items-center justify-center rounded-xl text-muted-foreground hover:bg-accent/40 hover:text-foreground"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 rounded-xl bg-card px-4"
              onClick={goToToday}
            >
              {t("calendar.todayButton")}
            </Button>
            <button
              type="button"
              aria-label={t("calendar.weekStrip.next")}
              onClick={() => shiftWeek(7)}
              className="flex size-9 items-center justify-center rounded-xl text-muted-foreground hover:bg-accent/40 hover:text-foreground"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
        <TaskFilterToolbar
          filters={filters}
          projects={projects}
          className="border-0 p-0"
        />
        <WeekStrip
          weekStart={weekStart}
          selectedIso={selectedIso}
          todayIso={todayIso}
          locale={locale}
          onSelect={handleSelectDay}
        />
      </div>

      <div
        ref={scrollContainerRef}
        className="min-h-32 flex-1 overflow-y-auto px-(--page-pad) pt-5 pb-8"
      >
        {isLoading ? (
          <div className="text-sm text-muted-foreground">
            {t("common.loading")}
          </div>
        ) : !hasAnything ? (
          <div className="rounded-2xl border border-hairline bg-card px-6 py-10 text-center">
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
            <div className="flex flex-col gap-4">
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
    </div>
  );
}
