import type { RecurrenceRule } from "@liaoran/shared/task-input/parse-task-input";
import {
  formatRecurrenceLabel,
  HOURLY_RECURRENCE,
  isHourlyRecurrence,
  type TaskRecurrence,
} from "@liaoran/shared";
import {
  addDays,
  endOfDay,
  formatLocalDate,
  isEndOfDay,
} from "@liaoran/shared/util/date";
import DateTimePicker from "@react-native-community/datetimepicker";
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  Clock,
  type LucideIcon,
  Repeat,
  Sun,
  Sunrise,
  X,
} from "lucide-react-native";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";
import {
  formatTaskDatePickerDate,
  formatTaskDatePickerTime,
} from "@liaoran/shared/util/date-display";
import { useI18n } from "../lib/i18n";
import type { TranslationKey } from "../locales";
import { cn } from "../lib/utils";
import { TONE_CLASSES } from "../styles/themes/classes";
import type { Theme } from "../styles/themes/colors";
import { ThemeConsumer } from "../styles/themes/theme-provider";

export type { RecurrenceRule } from "@liaoran/shared/task-input/parse-task-input";

const webDatePickerStyles = StyleSheet.create({
  weekdayCell: {
    flex: 1,
    textAlign: "center",
  },
  dayCell: {
    flex: 1,
    aspectRatio: 1,
  },
});

interface DateSheetProps {
  open: boolean;
  value: Date | null;
  onCommitDate: (next: Date | null) => void;
  /** Full recurrence: presets + Hourly (stored as interval/60);
   * other agent-set intervals display via their formatted label. */
  recurrence?: TaskRecurrence | null;
  onCommitRecurrence?: (next: TaskRecurrence | null) => void;
  onClose: () => void;
}

const RECURRENCE_LABEL_KEYS: Record<RecurrenceRule, TranslationKey> = {
  daily: "task.detail.recurrence.daily",
  weekly: "task.detail.recurrence.weekly",
  monthly: "task.detail.recurrence.monthly",
  yearly: "task.detail.recurrence.yearly",
};

function isSameDay(a: Date | null, b: Date | null): boolean {
  if (!a || !b) return false;
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function addMonths(d: Date, amount: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + amount, 1);
}

function calendarDaysForMonth(month: Date): Date[] {
  const first = startOfMonth(month);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatTimeInputValue(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function parseTimeInputValue(base: Date, raw: string): Date | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  const out = new Date(base);
  out.setHours(hours, minutes, 0, 0);
  return out;
}

/** At most one disclosure is open at a time — a union instead of
 * per-section booleans so "time spinner AND date dialog open" is
 * unrepresentable. "date" is only openable on Android (no inline
 * calendar exists there; the date row summons the native dialog). */
type DateSheetSection = "date" | "time" | "repeat";

interface DateSheetDisclosureState {
  open: boolean;
  openSection: DateSheetSection | null;
}

function isAndroidPickerSetEvent(event: unknown): boolean {
  return (
    typeof event === "object" &&
    event != null &&
    (event as { type?: unknown }).type === "set"
  );
}

function nextWeekday(now: Date, target: number, allowToday: boolean): Date {
  const dow = now.getDay();
  let delta = (target - dow + 7) % 7;
  if (delta === 0 && !allowToday) delta = 7;
  return endOfDay(addDays(now, delta));
}

interface QuickPick {
  key: string;
  labelKey: TranslationKey;
  icon: LucideIcon;
  tone: keyof typeof TONE_CLASSES;
  date: () => Date | null;
}

const QUICK_PICKS: QuickPick[] = [
  {
    key: "today",
    labelKey: "mobile.date.today",
    icon: Calendar,
    tone: "success",
    date: () => endOfDay(new Date()),
  },
  {
    key: "tomorrow",
    labelKey: "mobile.date.tomorrow",
    icon: Sunrise,
    tone: "warning",
    date: () => endOfDay(addDays(new Date(), 1)),
  },
  {
    key: "weekend",
    labelKey: "mobile.date.thisWeekend",
    icon: Sun,
    tone: "thinking",
    date: () => nextWeekday(new Date(), 6, true),
  },
  {
    key: "nextweek",
    labelKey: "mobile.date.nextWeek",
    icon: Calendar,
    tone: "info",
    date: () => nextWeekday(new Date(), 1, false),
  },
  {
    key: "none",
    labelKey: "mobile.date.noDate",
    icon: X,
    tone: "neutral",
    date: () => null,
  },
];

function isQuickPickMatch(pick: QuickPick, value: Date | null): boolean {
  if (pick.key === "none") return value == null;
  const target = pick.date();
  return isSameDay(target, value);
}

interface ThemedPickerProps {
  theme?: Theme;
  value: Date;
  mode: "date" | "time";
  iosDisplay: "inline" | "spinner";
  androidDisplay?: "default" | "spinner";
  onChange: (event: unknown, selected?: Date) => void;
}

function ThemedDateTimePicker({
  theme,
  value,
  mode,
  iosDisplay,
  androidDisplay = "default",
  onChange,
}: ThemedPickerProps) {
  if (Platform.OS === "web") {
    return mode === "date" ? (
      <WebDatePicker value={value} onChange={onChange} />
    ) : (
      <WebTimePicker value={value} onChange={onChange} />
    );
  }

  const colors = theme?.colors;
  const pickerStyle = colors
    ? { backgroundColor: colors.background }
    : undefined;
  const pickerKey = `${mode}-${theme?.name ?? "default"}`;

  if (Platform.OS === "ios") {
    return (
      <DateTimePicker
        key={pickerKey}
        value={value}
        mode={mode}
        display={iosDisplay}
        onChange={onChange}
        themeVariant={theme?.datePickerVariant}
        accentColor={colors?.primary}
        textColor={colors?.foreground}
        style={pickerStyle}
      />
    );
  }

  return (
    <DateTimePicker
      key={pickerKey}
      value={value}
      mode={mode}
      display={androidDisplay}
      onChange={onChange}
      positiveButton={{ textColor: colors?.primary }}
      negativeButton={{ textColor: colors?.mutedForeground }}
      neutralButton={{ textColor: colors?.mutedForeground }}
      style={pickerStyle}
    />
  );
}

interface DisclosureRowProps {
  icon: LucideIcon;
  label: string;
  value: string;
  valueMuted?: boolean;
  trailing: ReactNode;
  onPress: () => void;
  className?: string;
}

/** The icon+label / value+affordance row shared by the date, time,
 * and repeat disclosures — one styling path so the three can't drift. */
function DisclosureRow({
  icon,
  label,
  value,
  valueMuted,
  trailing,
  onPress,
  className,
}: DisclosureRowProps) {
  return (
    <Pressable
      onPress={onPress}
      className={cn(
        "flex-row items-center justify-between active:opacity-70",
        className,
      )}
    >
      <View className="flex-row items-center gap-2">
        <UiIcon as={icon} className="text-muted-foreground" size={16} />
        <Text className="text-muted-foreground text-sm">{label}</Text>
      </View>
      <View className="flex-row items-center gap-2">
        <Text
          className={
            valueMuted
              ? "text-muted-foreground text-sm"
              : "text-foreground text-sm"
          }
        >
          {value}
        </Text>
        {trailing}
      </View>
    </Pressable>
  );
}

function WebDatePicker({
  value,
  onChange,
}: {
  value: Date;
  onChange: (event: unknown, selected?: Date) => void;
}) {
  const { locale } = useI18n();
  const [visibleMonth, setVisibleMonth] = useState(() => startOfMonth(value));

  useEffect(() => {
    setVisibleMonth(startOfMonth(value));
  }, [value]);

  const days = useMemo(
    () => calendarDaysForMonth(visibleMonth),
    [visibleMonth],
  );
  const weeks = useMemo(() => {
    const rows: Date[][] = [];
    for (let i = 0; i < days.length; i += 7) rows.push(days.slice(i, i + 7));
    return rows;
  }, [days]);
  const weekdayLabels = useMemo(
    () =>
      Array.from({ length: 7 }, (_, index) =>
        new Date(2026, 5, 21 + index).toLocaleDateString(locale, {
          weekday: "short",
        }),
      ),
    [locale],
  );
  const monthLabel = formatLocalDate(visibleMonth).slice(0, 7);
  const today = useMemo(() => new Date(), []);

  return (
    <View className="px-3 pb-3">
      <View className="flex-row items-center justify-between py-2">
        <Pressable
          onPress={() => setVisibleMonth((prev) => addMonths(prev, -1))}
          className="h-9 w-9 items-center justify-center rounded-full active:bg-muted/20"
          hitSlop={6}
        >
          <UiIcon as={ChevronLeft} className="text-muted-foreground" size={18} />
        </Pressable>
        <Text className="text-foreground text-sm font-semibold">
          {monthLabel}
        </Text>
        <Pressable
          onPress={() => setVisibleMonth((prev) => addMonths(prev, 1))}
          className="h-9 w-9 items-center justify-center rounded-full active:bg-muted/20"
          hitSlop={6}
        >
          <UiIcon as={ChevronRight} className="text-muted-foreground" size={18} />
        </Pressable>
      </View>

      <View className="flex-row pb-1">
        {weekdayLabels.map((label) => (
          <Text
            key={label}
            className="text-muted-foreground text-xs font-medium"
            style={webDatePickerStyles.weekdayCell}
          >
            {label}
          </Text>
        ))}
      </View>

      {weeks.map((week) => (
        <View
          key={week[0]?.toISOString()}
          className="flex-row"
        >
          {week.map((day) => {
            const selected = isSameDay(day, value);
            const currentMonth = day.getMonth() === visibleMonth.getMonth();
            const isToday = isSameDay(day, today);
            return (
              <Pressable
                key={day.toISOString()}
                onPress={() => onChange({ type: "set" }, day)}
                className={cn(
                  "items-center justify-center rounded-full active:opacity-70",
                  selected
                    ? "bg-primary"
                    : isToday
                      ? "border border-primary/50"
                      : "border border-transparent",
                )}
                style={webDatePickerStyles.dayCell}
              >
                <Text
                  className={cn(
                    "text-sm",
                    selected
                      ? "text-primary-foreground font-semibold"
                      : currentMonth
                        ? "text-foreground"
                        : "text-muted-foreground/40",
                  )}
                >
                  {day.getDate()}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function WebTimePicker({
  value,
  onChange,
}: {
  value: Date;
  onChange: (event: unknown, selected?: Date) => void;
}) {
  const [draft, setDraft] = useState(() => formatTimeInputValue(value));

  useEffect(() => {
    setDraft(formatTimeInputValue(value));
  }, [value]);

  return (
    <View className="px-4 pb-3">
      <TextInput
        value={draft}
        onChangeText={setDraft}
        // Commit ONCE on unfocus — per-keystroke commits pushed a sync
        // write for every intermediate valid string. Invalid input
        // snaps back to the current value.
        onBlur={() => {
          const selected = parseTimeInputValue(value, draft);
          if (selected) {
            onChange({ type: "set" }, selected);
          } else {
            setDraft(formatTimeInputValue(value));
          }
        }}
        placeholder="09:00"
        keyboardType="numbers-and-punctuation"
        className="rounded-md border border-border bg-card px-3 py-2 text-foreground text-base"
      />
    </View>
  );
}

export function DateSheet(props: DateSheetProps) {
  return (
    <ThemeConsumer>
      {(context) => (
        <ThemedDateSheet {...props} theme={context?.theme} />
      )}
    </ThemeConsumer>
  );
}

function ThemedDateSheet({
  open,
  value,
  onCommitDate,
  recurrence,
  onCommitRecurrence,
  onClose,
  theme,
}: DateSheetProps & { theme?: Theme }) {
  const { t, locale } = useI18n();

  const [disclosureState, setDisclosureState] =
    useState<DateSheetDisclosureState>(() => ({ open, openSection: null }));

  // Draft-on-close: every adjustment inside the sheet edits this draft
  // only; the single commit (and sync push) happens when the sheet
  // closes. Seeded per open via the same render-time reset as the
  // disclosures.
  const [draftState, setDraftState] = useState<{
    forOpen: boolean;
    value: Date | null;
    recurrence: TaskRecurrence | null;
    dateDirty: boolean;
    recurrenceDirty: boolean;
  }>(() => ({
    forOpen: open,
    value: value ?? null,
    recurrence: recurrence ?? null,
    dateDirty: false,
    recurrenceDirty: false,
  }));

  if (disclosureState.open !== open) {
    setDisclosureState({ open, openSection: null });
  }
  if (draftState.forOpen !== open) {
    setDraftState({
      forOpen: open,
      value: value ?? null,
      recurrence: recurrence ?? null,
      dateDirty: false,
      recurrenceDirty: false,
    });
  }
  const draftValue = draftState.value;
  // Render-synced mirror: commit paths that fire in the same event as
  // a draft mutation pass an override; all others read the mirror,
  // never a stale closure — and no side effects live inside setState
  // updaters.
  const draftRef = useRef(draftState);
  draftRef.current = draftState;

  function setDraftDate(next: Date | null) {
    setDraftState((d) => ({ ...d, value: next, dateDirty: true }));
  }

  function setDraftRecurrence(next: TaskRecurrence | null) {
    setDraftState((d) => ({ ...d, recurrence: next, recurrenceDirty: true }));
  }

  /** Commit dirty drafts, then close. */
  function commitAndClose(override?: { value?: Date | null }) {
    const d = draftRef.current;
    const hasOverride = !!override && "value" in override;
    const finalValue = hasOverride ? (override.value ?? null) : d.value;
    if (d.dateDirty || hasOverride) {
      onCommitDate(finalValue);
    }
    if (onCommitRecurrence && d.recurrenceDirty) {
      onCommitRecurrence(finalValue === null ? null : d.recurrence);
    }
    onClose();
  }

  const { openSection } = disclosureState;
  const dateOpen = openSection === "date";
  const timeOpen = openSection === "time";
  const repeatOpen = openSection === "repeat";

  function setOpenSection(next: DateSheetSection | null) {
    setDisclosureState((current) =>
      current.openSection === next ? current : { ...current, openSection: next },
    );
  }

  // The native inline calendar can't represent null: its `value` falls
  // back to today, so tapping today may not fire onChange. Seed the
  // DRAFT with today (not dirty — dismissing without an action commits
  // nothing; the old code committed a date merely for opening).
  useEffect(() => {
    if (open && Platform.OS !== "android" && draftValue == null) {
      setDraftState((d) =>
        d.value == null ? { ...d, value: endOfDay(new Date()) } : d,
      );
    }
  }, [open, draftValue]);

  const includeTime = draftValue ? !isEndOfDay(draftValue) : false;
  const showRecurrence = onCommitRecurrence != null;
  const recurrenceOptions = useMemo(
    (): { value: RecurrenceRule | "hourly" | null; label: string }[] => [
      { value: null, label: t("mobile.date.none") },
      { value: "hourly", label: t("task.detail.recurrence.hourly") },
      ...(Object.keys(RECURRENCE_LABEL_KEYS) as RecurrenceRule[]).map(
        (rule) => ({
          value: rule,
          label: t(RECURRENCE_LABEL_KEYS[rule]),
        }),
      ),
    ],
    [t],
  );
  const selectedRecurrenceLabel = draftState.recurrence
    ? formatRecurrenceLabel(draftState.recurrence, t)
    : t("mobile.date.none");

  function pick(p: QuickPick) {
    commitAndClose({ value: p.date() });
  }

  function handleDateChange(event: unknown, selected?: Date) {
    if (Platform.OS === "android" && !isAndroidPickerSetEvent(event)) {
      // Android cancel: close only the native dialog — the sheet stays
      // so time/repeat remain reachable.
      setOpenSection(null);
      return;
    }
    if (!selected) {
      if (Platform.OS === "android") setOpenSection(null);
      return;
    }
    let next: Date;
    if (includeTime && draftValue) {
      next = new Date(selected);
      next.setHours(draftValue.getHours(), draftValue.getMinutes(), 0, 0);
    } else {
      // endOfDay overwrites the time, so the startOfDay step was a no-op.
      next = endOfDay(selected);
    }
    // Draft only, on every platform: Android used to commitAndClose
    // here, which slammed the sheet shut before time/repeat could ever
    // be set. Commit happens on Done/backdrop like everywhere else.
    setDraftDate(next);
    if (Platform.OS === "android") setOpenSection(null);
  }

  function handleTimeChange(event: unknown, selected?: Date) {
    if (Platform.OS === "android" && !isAndroidPickerSetEvent(event)) {
      setOpenSection(null);
      return;
    }
    if (!selected || !draftValue) {
      if (Platform.OS === "android") setOpenSection(null);
      return;
    }
    const d = new Date(draftValue);
    d.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
    setDraftDate(d);
    if (Platform.OS === "android") setOpenSection(null);
  }

  function addTime() {
    const base = draftValue ?? new Date();
    const d = new Date(base);
    if (isEndOfDay(d)) d.setHours(9, 0, 0, 0);
    setDraftDate(d);
    setOpenSection("time");
  }

  function clearTime() {
    if (!draftValue) return;
    setDraftDate(endOfDay(draftValue));
    setOpenSection(null);
  }

  const activeQuickKey = useMemo(() => {
    return QUICK_PICKS.find((p) => isQuickPickMatch(p, draftValue))?.key ?? null;
  }, [draftValue]);

  // One instance shared by both platform arms below — only the wrapper
  // (Android: on-demand behind the date row; elsewhere: inline) differs.
  const datePicker = (
    <ThemedDateTimePicker
      theme={theme}
      value={draftValue ?? new Date()}
      mode="date"
      iosDisplay="inline"
      androidDisplay="default"
      onChange={handleDateChange}
    />
  );

  return (
    <BottomSheet open={open} onClose={() => commitAndClose()} maxHeightRatio={0.92}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={() => commitAndClose()} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("mobile.date.title")}
        </Text>
        <Pressable onPress={() => commitAndClose()} hitSlop={8}>
          <Text className="text-primary text-base font-medium">
            {t("mobile.common.done")}
          </Text>
        </Pressable>
      </View>

      {/* Blur-to-collapse for the INLINE time spinner (iOS/web —
          Android's time picker is a native dialog with its own
          outside-tap cancel): any touch in the sheet body collapses
          it; the time section stops propagation so using the spinner
          doesn't collapse itself. Raw onTouchStart, not a Pressable,
          so children keep their own press handling. */}
      <ScrollView
        style={{ flexShrink: 1 }}
        keyboardShouldPersistTaps="handled"
        onTouchStart={() => {
          if (timeOpen) setOpenSection(null);
        }}
      >
        <View className="px-4 py-3 flex-row flex-wrap gap-2">
          {QUICK_PICKS.map((p) => {
            const active = activeQuickKey === p.key;
            const tokenClasses = TONE_CLASSES[p.tone];
            return (
              <Pressable
                key={p.key}
                onPress={() => pick(p)}
                className={cn(
                  "flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 active:opacity-70",
                  active
                    ? `${tokenClasses.bg} ${tokenClasses.border}`
                    : "border-border bg-card",
                )}
              >
                <UiIcon
                  as={p.icon}
                  className={active ? tokenClasses.text : "text-muted-foreground"}
                  size={14}
                />
                <Text
                  className={cn(
                    "text-sm",
                    active ? tokenClasses.text : "text-foreground",
                  )}
                >
                  {t(p.labelKey)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {Platform.OS === "android" ? (
          // No inline calendar exists on Android — the library's date
          // picker is a modal dialog. A disclosure row summons it on
          // demand (instead of unconditionally, which popped the dialog
          // over the sheet the moment it opened), so the sheet stays
          // alive and time/repeat remain reachable after picking.
          <View className="border-t border-border px-4 py-3">
            <DisclosureRow
              icon={Calendar}
              label={t("mobile.date.title")}
              value={
                draftValue
                  ? formatTaskDatePickerDate(draftValue, locale)
                  : t("mobile.date.none")
              }
              valueMuted={!draftValue}
              trailing={
                <UiIcon
                  as={ChevronRight}
                  className="text-muted-foreground"
                  size={14}
                />
              }
              onPress={() => setOpenSection("date")}
            />
            {dateOpen && datePicker}
          </View>
        ) : (
          <View
            className="border-t border-border"
            style={
              theme ? { backgroundColor: theme.colors.background } : undefined
            }
          >
            {datePicker}
          </View>
        )}

        {draftValue && (
          <View
            className="border-t border-border px-4 py-3"
            onTouchStart={(e) => e.stopPropagation()}
          >
            <DisclosureRow
              icon={Clock}
              label={t("mobile.date.time")}
              value={
                includeTime
                  ? formatTaskDatePickerTime(draftValue, locale)
                  : t("mobile.date.none")
              }
              valueMuted={!includeTime}
              trailing={
                includeTime ? (
                  <Pressable onPress={clearTime} hitSlop={8}>
                    <UiIcon
                      as={X}
                      className="text-muted-foreground"
                      size={14}
                    />
                  </Pressable>
                ) : (
                  <UiIcon
                    as={ChevronRight}
                    className="text-muted-foreground"
                    size={14}
                  />
                )
              }
              onPress={() =>
                includeTime
                  ? setOpenSection(timeOpen ? null : "time")
                  : addTime()
              }
            />
            {includeTime && timeOpen && (
              <View
                className="mt-1"
                style={
                  theme ? { backgroundColor: theme.colors.background } : undefined
                }
              >
                <ThemedDateTimePicker
                  theme={theme}
                  value={draftValue ?? new Date()}
                  mode="time"
                  iosDisplay="spinner"
                  androidDisplay="spinner"
                  onChange={handleTimeChange}
                />
              </View>
            )}
          </View>
        )}

        {draftValue && showRecurrence && (
          <View className="border-t border-border">
            <DisclosureRow
              className="px-4 py-3"
              icon={Repeat}
              label={t("mobile.date.repeat")}
              value={selectedRecurrenceLabel}
              trailing={
                <UiIcon
                  as={repeatOpen ? ChevronDown : ChevronRight}
                  className="text-muted-foreground"
                  size={14}
                />
              }
              onPress={() => setOpenSection(repeatOpen ? null : "repeat")}
            />
            {repeatOpen && (
              <View className="border-t border-border">
                {recurrenceOptions.map((opt) => {
                  // An hourly value has rule "interval", which never
                  // collides with a preset or the null option.
                  const selected =
                    opt.value === "hourly"
                      ? isHourlyRecurrence(draftState.recurrence)
                      : (draftState.recurrence?.rule ?? null) === opt.value;
                  return (
                    <Pressable
                      key={opt.value ?? "none"}
                      onPress={() => {
                        setDraftRecurrence(
                          opt.value === "hourly"
                            ? HOURLY_RECURRENCE
                            : opt.value
                              ? { rule: opt.value, strategy: "fluid" }
                              : null,
                        );
                        setOpenSection(null);
                      }}
                      className="flex-row items-center px-4 py-3 active:bg-muted/20"
                    >
                      <Text className="text-foreground text-base flex-1">
                        {opt.label}
                      </Text>
                      {selected && (
                        <UiIcon as={Check} className="text-primary" size={18} />
                      )}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </BottomSheet>
  );
}
