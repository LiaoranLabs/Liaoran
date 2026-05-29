import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Repeat as RepeatIcon,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type RecurrenceRule = "daily" | "weekly" | "monthly" | "yearly";

type InlineCalendarProps = {
  /** Selected date (with optional time) or null. */
  value: Date | null;
  /** Fires with a Date when a day is selected, or null to clear. */
  onChange: (next: Date | null) => void;
  /** Locale used for month headers, weekday labels, and date aria labels. */
  locale?: string;
  /** Optional "Today" button label (defaults to the localized "Today"). */
  todayLabel?: string;
  /** Optional clear-button relabel (defaults to the localized "Clear"). */
  clearLabel?: string;
  /**
   * Recurrence rule. Only renders a Repeat row when this AND the
   * matching setter are provided.
   */
  recurrence?: RecurrenceRule | null;
  onRecurrenceChange?: (next: RecurrenceRule | null) => void;
};

const RECURRENCE_OPTIONS: RecurrenceRule[] = [
  "daily",
  "weekly",
  "monthly",
  "yearly",
];

const DEFAULT_WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
// Default time used when the "Add time" toggle is first flipped on.
const DEFAULT_TIME = { hours: 9, minutes: 0 };

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatTimeInput(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * A Date is "time-bearing" if its time component is anything other
 * than the end-of-day sentinel we emit when "Add time" is off. This
 * lets us round-trip the toggle state from a stored value.
 */
function isEndOfDay(d: Date): boolean {
  return d.getHours() === 23 && d.getMinutes() === 59 && d.getSeconds() === 59;
}

function withTime(day: Date, hours: number, minutes: number): Date {
  const out = new Date(day);
  out.setHours(hours, minutes, 0, 0);
  return out;
}

function withEndOfDay(day: Date): Date {
  const out = new Date(day);
  out.setHours(23, 59, 59, 999);
  return out;
}

interface MonthCell {
  date: Date;
  inMonth: boolean;
  iso: string;
}

function monthGrid(viewYear: number, viewMonth: number): MonthCell[] {
  const first = new Date(viewYear, viewMonth, 1);
  const startWeekday = first.getDay(); // 0 = Sunday
  const start = new Date(viewYear, viewMonth, 1 - startWeekday);
  const cells: MonthCell[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    cells.push({
      date: d,
      inMonth: d.getMonth() === viewMonth,
      iso: isoDay(d),
    });
  }
  return cells;
}

function formatHeader(
  viewYear: number,
  viewMonth: number,
  locale?: string,
): string {
  return new Date(viewYear, viewMonth, 1).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
  });
}

export function InlineCalendar({
  value,
  onChange,
  locale,
  todayLabel,
  clearLabel,
  recurrence,
  onRecurrenceChange,
}: InlineCalendarProps) {
  const { locale: appLocale, t } = useI18n();
  const resolvedLocale = locale ?? appLocale;
  const recurrenceLabels: Record<RecurrenceRule, string> = {
    daily: t("task.detail.recurrence.daily"),
    weekly: t("task.detail.recurrence.weekly"),
    monthly: t("task.detail.recurrence.monthly"),
    yearly: t("task.detail.recurrence.yearly"),
  };
  const todayIso = useMemo(() => isoDay(new Date()), []);
  const initial = value ?? new Date();
  const [view, setView] = useState({
    year: initial.getFullYear(),
    month: initial.getMonth(),
  });
  const [hasTime, setHasTime] = useState<boolean>(
    () => value != null && !isEndOfDay(value),
  );

  const selectedIso = value ? isoDay(value) : null;
  const timeInput = value && hasTime ? formatTimeInput(value) : "";

  const cells = useMemo(() => monthGrid(view.year, view.month), [view]);
  const visibleWeekdays = useMemo(() => {
    if (!resolvedLocale || resolvedLocale.toLowerCase().startsWith("en")) {
      return DEFAULT_WEEKDAYS;
    }
    const formatter = new Intl.DateTimeFormat(resolvedLocale, {
      weekday: "short",
    });
    const sunday = new Date(2026, 7, 2); // 2026-08-02 is a Sunday
    return Array.from({ length: 7 }, (_, index) => {
      const d = new Date(sunday);
      d.setDate(sunday.getDate() + index);
      return formatter.format(d);
    });
  }, [resolvedLocale]);

  function emit(day: Date, time: boolean) {
    onChange(
      time
        ? withTime(
            day,
            value?.getHours() ?? DEFAULT_TIME.hours,
            value?.getMinutes() ?? DEFAULT_TIME.minutes,
          )
        : withEndOfDay(day),
    );
  }

  function pickDay(day: Date) {
    emit(day, hasTime);
  }

  function toggleTime(next: boolean) {
    setHasTime(next);
    if (value) emit(value, next);
  }

  function pickTime(hhmm: string) {
    if (!value) return;
    const [h, m] = hhmm.split(":").map((p) => Number.parseInt(p, 10));
    if (!Number.isFinite(h) || !Number.isFinite(m)) return;
    onChange(withTime(value, h, m));
  }

  function goPrev() {
    setView((v) =>
      v.month === 0
        ? { year: v.year - 1, month: 11 }
        : { year: v.year, month: v.month - 1 },
    );
  }
  function goNext() {
    setView((v) =>
      v.month === 11
        ? { year: v.year + 1, month: 0 }
        : { year: v.year, month: v.month + 1 },
    );
  }
  function goToday() {
    const now = new Date();
    setView({ year: now.getFullYear(), month: now.getMonth() });
    emit(now, hasTime);
  }

  return (
    <div className="select-none">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={goPrev}
          className="rounded p-1 text-muted-foreground hover:bg-accent/40 hover:text-foreground"
          aria-label={t("calendar.monthPicker.previous")}
        >
          <ChevronLeft className="size-4" />
        </button>
        <span className="text-sm font-medium">
          {formatHeader(view.year, view.month, resolvedLocale)}
        </span>
        <button
          type="button"
          onClick={goNext}
          className="rounded p-1 text-muted-foreground hover:bg-accent/40 hover:text-foreground"
          aria-label={t("calendar.monthPicker.next")}
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="mb-1 grid grid-cols-7 gap-0.5 text-center text-[10px] uppercase tracking-wide text-muted-foreground">
        {visibleWeekdays.map((w: string) => (
          <div key={w} className="py-1">
            {w}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map(({ date, inMonth, iso }) => {
          const isToday = iso === todayIso;
          const isSelected = iso === selectedIso;
          return (
            <button
              key={iso}
              type="button"
              onClick={() => pickDay(date)}
              className={cn(
                "h-8 rounded text-xs transition-colors",
                inMonth ? "text-foreground" : "text-muted-foreground/50",
                !isSelected && "hover:bg-accent/40",
                isSelected &&
                  "bg-primary text-primary-foreground hover:bg-primary/90",
                isToday && !isSelected && "ring-1 ring-primary/40",
              )}
              aria-label={date.toLocaleDateString(resolvedLocale, {
                year: "numeric",
                month: "long",
                day: "numeric",
              })}
              aria-pressed={isSelected}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>
      {value && (
        <div className="mt-3 flex h-7 items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock className="size-3" />
            {t("mobile.date.time")}
          </span>
          <div className="flex h-full items-center gap-1.5">
            {hasTime ? (
              <>
                <input
                  type="time"
                  value={timeInput}
                  onChange={(e) => pickTime(e.target.value)}
                  className="h-full rounded-md border border-input bg-background/60 px-2 text-xs text-foreground"
                  aria-label={t("mobile.date.time")}
                />
                <button
                  type="button"
                  onClick={() => toggleTime(false)}
                  className="rounded p-0.5 text-muted-foreground/70 hover:bg-accent/40 hover:text-foreground"
                  aria-label={t("task.detail.clearTime")}
                >
                  <X className="size-3" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => toggleTime(true)}
                className="h-full rounded-md border border-input bg-background/60 px-2 text-xs text-muted-foreground hover:bg-accent/30 hover:text-foreground"
              >
                {t("task.detail.none")}
              </button>
            )}
          </div>
        </div>
      )}
      {value && onRecurrenceChange && (
        <div className="mt-2 flex h-7 items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <RepeatIcon className="size-3" />
            {t("task.detail.recurrence")}
          </span>
          <div className="flex h-full items-center gap-1.5">
            {recurrence ? (
              <>
                <select
                  value={recurrence}
                  onChange={(e) =>
                    onRecurrenceChange(e.target.value as RecurrenceRule)
                  }
                  className="h-full rounded-md border border-input bg-background/60 px-2 text-xs text-foreground"
                  aria-label={t("task.detail.recurrence")}
                >
                  {RECURRENCE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {recurrenceLabels[opt]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onRecurrenceChange(null)}
                  className="rounded p-0.5 text-muted-foreground/70 hover:bg-accent/40 hover:text-foreground"
                  aria-label={t("task.detail.clearRecurrence")}
                >
                  <X className="size-3" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => onRecurrenceChange("daily")}
                className="h-full rounded-md border border-input bg-background/60 px-2 text-xs text-muted-foreground hover:bg-accent/30 hover:text-foreground"
              >
                {t("task.detail.none")}
              </button>
            )}
          </div>
        </div>
      )}
      <div className="mt-2 flex items-center justify-between text-xs">
        <button
          type="button"
          onClick={goToday}
          className="text-muted-foreground hover:text-foreground"
        >
          {todayLabel ?? t("common.today")}
        </button>
        <button
          type="button"
          onClick={() => onChange(null)}
          className="text-muted-foreground hover:text-destructive"
        >
          {clearLabel ?? t("task.detail.waitingClear")}
        </button>
      </div>
    </div>
  );
}
