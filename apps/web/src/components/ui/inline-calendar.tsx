import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Repeat as RepeatIcon,
  X,
} from "lucide-react";
import { NumberField } from "@base-ui/react/number-field";
import {
  DEV_MINUTE_PRESET_MINUTES,
  formatLocalDate,
  formatRecurrenceLabel,
  HOURLY_RECURRENCE,
  isHourlyRecurrence,
  matchedMinutePreset,
  minuteIntervalRecurrence,
  type TaskRecurrence,
} from "@liaoran/shared";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useIsDevMode } from "@/hooks/use-app-config";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type RecurrenceRule = "daily" | "weekly" | "monthly" | "yearly";

type InlineCalendarProps = {
  value: Date | null;

  onChange: (next: Date | null, time?: string | null) => void;
  time?: string | null;

  locale?: string;

  todayLabel?: string;

  clearLabel?: string;

  recurrence?: TaskRecurrence | null;
  onRecurrenceChange?: (next: TaskRecurrence | null) => void;
};

const RECURRENCE_OPTIONS: RecurrenceRule[] = [
  "daily",
  "weekly",
  "monthly",
  "yearly",
];

const DEFAULT_WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

const DEFAULT_TIME = { hours: 9, minutes: 0 };
const TIME_NUMBER_FORMAT = {
  maximumFractionDigits: 0,
  minimumIntegerDigits: 2,
  useGrouping: false,
} satisfies Intl.NumberFormatOptions;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function isEndOfDay(d: Date): boolean {
  return d.getHours() === 23 && d.getMinutes() === 59 && d.getSeconds() === 59;
}

function withTime(day: Date, hours: number, minutes: number): Date {
  const out = new Date(day);
  out.setHours(hours, minutes, 0, 0);
  return out;
}

function calendarClock(
  value: Date | null,
  time: string | null | undefined,
  hasTime: boolean,
): { hours: number; minutes: number } {
  if (time)
    return { hours: Number(time.slice(0, 2)), minutes: Number(time.slice(3)) };
  if (value && hasTime)
    return { hours: value.getHours(), minutes: value.getMinutes() };
  return DEFAULT_TIME;
}

function validTimePart(value: number | null, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= max
  );
}

function withEndOfDay(day: Date): Date {
  const out = new Date(day);
  out.setHours(23, 59, 59, 999);
  return out;
}

interface TimeFieldsProps {
  hours: number;
  minutes: number;
  label: string;
  onChange: (hours: number, minutes: number) => void;
}

function TimeFields({ hours, minutes, label, onChange }: TimeFieldsProps) {
  const hourInputRef = useRef<HTMLInputElement>(null);
  const minuteInputRef = useRef<HTMLInputElement>(null);

  const [draft, setDraft] = useState({ hours, minutes });
  useEffect(() => {
    setDraft({ hours, minutes });
  }, [hours, minutes]);

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const committedRef = useRef({ hours, minutes });
  committedRef.current = { hours, minutes };
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(
    () => () => {
      const pending = draftRef.current;
      const committed = committedRef.current;
      if (
        pending.hours !== committed.hours ||
        pending.minutes !== committed.minutes
      ) {
        onChangeRef.current(pending.hours, pending.minutes);
      }
    },
    [],
  );

  function commitDraft(next = draft) {
    if (next.hours !== hours || next.minutes !== minutes) {
      onChange(next.hours, next.minutes);
    }
  }

  function focusMinuteInput() {
    minuteInputRef.current?.focus();
    minuteInputRef.current?.select();
  }

  function pickHour(next: number | null) {
    if (!validTimePart(next, 23)) return;
    setDraft((d) => ({ ...d, hours: next }));
  }

  function pickMinute(next: number | null) {
    if (!validTimePart(next, 59)) return;
    setDraft((d) => ({ ...d, minutes: next }));
  }

  function splitPastedTime(text: string) {
    const digits = text.replace(/\D/g, "");
    if (digits.length < 3) return false;
    const nextHours = Number.parseInt(digits.slice(0, 2), 10);
    const nextMinutes = Number.parseInt(digits.slice(2, 4), 10);
    if (!validTimePart(nextHours, 23) || !validTimePart(nextMinutes, 59)) {
      return false;
    }
    setDraft({ hours: nextHours, minutes: nextMinutes });
    requestAnimationFrame(focusMinuteInput);
    return true;
  }

  function handleHourKeyUp(event: KeyboardEvent<HTMLInputElement>) {
    const digits = event.currentTarget.value.replace(/\D/g, "");
    const nextHours = Number.parseInt(digits, 10);
    if (
      /^\d$/.test(event.key) &&
      digits.length >= 2 &&
      validTimePart(nextHours, 23)
    ) {
      focusMinuteInput();
    }
  }

  return (
    <div
      className="flex h-full items-center rounded-md border border-input bg-background/60 px-1 text-xs tabular-nums text-foreground"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          commitDraft();
        }
      }}
    >
      <NumberField.Root
        value={draft.hours}
        min={0}
        max={23}
        step={1}
        allowOutOfRange
        format={TIME_NUMBER_FORMAT}
        locale="en-US"
        onValueChange={pickHour}
      >
        <NumberField.Input
          ref={hourInputRef}
          inputMode="numeric"
          maxLength={2}
          aria-label={`${label} hours`}
          onFocus={(event) => event.currentTarget.select()}
          onKeyUp={handleHourKeyUp}
          onPasteCapture={(event) => {
            if (!splitPastedTime(event.clipboardData.getData("text"))) {
              return;
            }
            event.preventDefault();
          }}
          className="h-full w-6 bg-transparent text-center outline-none"
        />
      </NumberField.Root>
      <span className="px-0.5 text-muted-foreground">:</span>
      <NumberField.Root
        value={draft.minutes}
        min={0}
        max={59}
        step={1}
        allowOutOfRange
        format={TIME_NUMBER_FORMAT}
        locale="en-US"
        onValueChange={pickMinute}
      >
        <NumberField.Input
          ref={minuteInputRef}
          inputMode="numeric"
          maxLength={2}
          aria-label={`${label} minutes`}
          onFocus={(event) => event.currentTarget.select()}
          className="h-full w-6 bg-transparent text-center outline-none"
        />
      </NumberField.Root>
    </div>
  );
}

interface MonthCell {
  date: Date;
  inMonth: boolean;
  iso: string;
}

function monthGrid(viewYear: number, viewMonth: number): MonthCell[] {
  const first = new Date(viewYear, viewMonth, 1);
  const startWeekday = first.getDay();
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
  _locale?: string,
): string {
  return formatLocalDate(new Date(viewYear, viewMonth, 1)).slice(0, 7);
}

function calendarWeekdays(locale?: string): readonly string[] {
  if (!locale || locale.toLowerCase().startsWith("en")) {
    return DEFAULT_WEEKDAYS;
  }
  const formatter = new Intl.DateTimeFormat(locale, {
    weekday: "short",
  });
  const sunday = new Date(2026, 7, 2);
  return Array.from({ length: 7 }, (_, index) => {
    const d = new Date(sunday);
    d.setDate(sunday.getDate() + index);
    return formatter.format(d);
  });
}

export function InlineCalendar({
  value,
  onChange,
  time,
  locale,
  todayLabel,
  clearLabel,
  recurrence,
  onRecurrenceChange,
}: InlineCalendarProps) {
  const { locale: appLocale, t } = useI18n();
  const resolvedLocale = locale ?? appLocale;

  const devMinutePresets: readonly number[] = useIsDevMode()
    ? DEV_MINUTE_PRESET_MINUTES
    : [];
  const matchedDevPreset = recurrence
    ? matchedMinutePreset(recurrence, devMinutePresets)
    : null;
  const recurrenceLabels: Record<RecurrenceRule, string> = {
    daily: t("task.detail.recurrence.daily"),
    weekly: t("task.detail.recurrence.weekly"),
    monthly: t("task.detail.recurrence.monthly"),
    yearly: t("task.detail.recurrence.yearly"),
  };
  const today = new Date();
  const todayIso = isoDay(today);
  const initial = value ?? today;
  const [view, setView] = useState({
    year: initial.getFullYear(),
    month: initial.getMonth(),
  });
  const [legacyHasTime, setHasTime] = useState<boolean>(
    () => value != null && !isEndOfDay(value),
  );

  const hasTime = time === undefined ? legacyHasTime : time !== null;
  const selectedIso = value ? isoDay(value) : null;
  const { hours: hoursValue, minutes: minutesValue } = calendarClock(
    value,
    time,
    hasTime,
  );

  const cells = useMemo(() => monthGrid(view.year, view.month), [view]);
  const visibleWeekdays = useMemo(
    () => calendarWeekdays(resolvedLocale),
    [resolvedLocale],
  );

  function emit(day: Date, time: boolean) {
    onChange(
      time ? withTime(day, hoursValue, minutesValue) : withEndOfDay(day),
      time ? `${pad(hoursValue)}:${pad(minutesValue)}` : null,
    );
  }

  function pickDay(day: Date) {
    emit(day, hasTime);
  }

  const timeClearedRef = useRef(false);

  function toggleTime(next: boolean) {
    timeClearedRef.current = !next;
    setHasTime(next);
    emit(value ?? today, next);
  }

  function pickTime(hours: number, minutes: number) {
    if (timeClearedRef.current) return;
    onChange(
      withTime(value ?? today, hours, minutes),
      `${pad(hours)}:${pad(minutes)}`,
    );
  }

  function setRecurrence(next: TaskRecurrence | null) {
    if (!value) onChange(withEndOfDay(today), null);
    onRecurrenceChange?.(next);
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
    const now = today;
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
              aria-label={formatLocalDate(date)}
              aria-pressed={isSelected}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>
      {onRecurrenceChange && (
        <div className="mt-3 flex h-7 items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock className="size-3" />
            {t("mobile.date.time")}
          </span>
          <div className="flex h-full items-center gap-1.5">
            {hasTime ? (
              <>
                <TimeFields
                  hours={hoursValue}
                  minutes={minutesValue}
                  label={t("mobile.date.time")}
                  onChange={pickTime}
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
      {onRecurrenceChange && (
        <div className="mt-2 flex h-7 items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <RepeatIcon className="size-3" />
            {t("task.detail.recurrence")}
          </span>
          <div className="flex h-full items-center gap-1.5">
            {recurrence ? (
              <>
                <select
                  value={
                    recurrence.rule === "interval"
                      ? isHourlyRecurrence(recurrence)
                        ? "hourly"
                        : matchedDevPreset !== null
                          ? `dev-minutes-${matchedDevPreset}`
                          : "interval"
                      : recurrence.rule
                  }
                  onChange={(e) => {
                    const next = e.target.value;
                    setRecurrence(
                      next === "hourly"
                        ? HOURLY_RECURRENCE
                        : next.startsWith("dev-minutes-")
                          ? minuteIntervalRecurrence(
                              Number(next.slice("dev-minutes-".length)),
                            )
                          : { rule: next as RecurrenceRule, strategy: "fluid" },
                    );
                  }}
                  className="h-full rounded-md border border-input bg-background/60 px-2 text-xs text-foreground"
                  aria-label={t("task.detail.recurrence")}
                >
                  {devMinutePresets.map((minutes) => (
                    <option key={minutes} value={`dev-minutes-${minutes}`}>
                      {formatRecurrenceLabel(
                        minuteIntervalRecurrence(minutes),
                        t,
                      )}
                    </option>
                  ))}
                  <option value="hourly">
                    {t("task.detail.recurrence.hourly")}
                  </option>
                  {RECURRENCE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {recurrenceLabels[opt]}
                    </option>
                  ))}
                  {recurrence.rule === "interval" &&
                    !isHourlyRecurrence(recurrence) &&
                    matchedDevPreset === null && (
                      <option value="interval" disabled>
                        {formatRecurrenceLabel(recurrence, t)}
                      </option>
                    )}
                </select>
                <button
                  type="button"
                  onClick={() => setRecurrence(null)}
                  className="rounded p-0.5 text-muted-foreground/70 hover:bg-accent/40 hover:text-foreground"
                  aria-label={t("task.detail.clearRecurrence")}
                >
                  <X className="size-3" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() =>
                  setRecurrence({ rule: "daily", strategy: "fluid" })
                }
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
          onClick={() => onChange(null, null)}
          className="text-muted-foreground hover:text-destructive"
        >
          {clearLabel ?? t("task.detail.waitingClear")}
        </button>
      </div>
    </div>
  );
}
