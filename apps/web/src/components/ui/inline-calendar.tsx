import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";

type InlineCalendarProps = {
  /** Selected date (yyyy-mm-dd) or null. */
  value: string | null;
  /** Fires with yyyy-mm-dd when a day is clicked, or null to clear. */
  onChange: (next: string | null) => void;
  /** Localized weekday short labels, Sun..Sat. Defaults to en. */
  weekdays?: readonly string[];
  /** Optional "Today" button label. */
  todayLabel?: string;
  /** Optional "Clear" button label. */
  clearLabel?: string;
};

const DEFAULT_WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toDateString(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDateString(s: string | null): Date | null {
  if (!s) return null;
  const [y, m, d] = s.split("-").map((p) => Number.parseInt(p, 10));
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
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
      iso: toDateString(d),
    });
  }
  return cells;
}

function formatHeader(viewYear: number, viewMonth: number, locale?: string): string {
  return new Date(viewYear, viewMonth, 1).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
  });
}

export function InlineCalendar({
  value,
  onChange,
  weekdays = DEFAULT_WEEKDAYS,
  todayLabel = "Today",
  clearLabel = "Clear",
}: InlineCalendarProps) {
  const todayIso = useMemo(() => toDateString(new Date()), []);
  const initial = parseDateString(value) ?? new Date();
  const [view, setView] = useState({
    year: initial.getFullYear(),
    month: initial.getMonth(),
  });

  const cells = useMemo(() => monthGrid(view.year, view.month), [view]);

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
    onChange(toDateString(now));
  }

  return (
    <div className="select-none">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={goPrev}
          className="rounded p-1 text-muted-foreground hover:bg-accent/40 hover:text-foreground"
          aria-label="Previous month"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-sm font-medium">
          {formatHeader(view.year, view.month)}
        </span>
        <button
          type="button"
          onClick={goNext}
          className="rounded p-1 text-muted-foreground hover:bg-accent/40 hover:text-foreground"
          aria-label="Next month"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <div className="mb-1 grid grid-cols-7 gap-0.5 text-center text-[10px] uppercase tracking-wide text-muted-foreground">
        {weekdays.map((w) => (
          <div key={w} className="py-1">
            {w}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map(({ date, inMonth, iso }) => {
          const isToday = iso === todayIso;
          const isSelected = iso === value;
          return (
            <button
              key={iso}
              type="button"
              onClick={() => onChange(iso)}
              className={cn(
                "h-8 rounded text-xs transition-colors",
                inMonth ? "text-foreground" : "text-muted-foreground/50",
                !isSelected && "hover:bg-accent/40",
                isSelected && "bg-primary text-primary-foreground hover:bg-primary/90",
                isToday && !isSelected && "ring-1 ring-primary/40",
              )}
              aria-label={date.toLocaleDateString(undefined, {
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
      <div className="mt-2 flex items-center justify-between text-xs">
        <button
          type="button"
          onClick={goToday}
          className="text-muted-foreground hover:text-foreground"
        >
          {todayLabel}
        </button>
        <button
          type="button"
          onClick={() => onChange(null)}
          className="text-muted-foreground hover:text-destructive"
        >
          {clearLabel}
        </button>
      </div>
    </div>
  );
}
