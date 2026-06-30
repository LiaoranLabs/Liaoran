import type { RecurrenceRule } from "@liaoran/shared/task-input/parse-task-input";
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
import { useEffect, useMemo, useState } from "react";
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
  formatDatePickerRowValue,
  formatTaskDatePickerTime,
} from "@liaoran/shared/util/date-display";
import { useI18n } from "../lib/i18n";
import type { TranslationKey } from "../locales";
import { cn } from "../lib/utils";
import {
  shouldCloseAndroidDateTimePickerEvent,
  shouldCommitAndroidDateTimePickerEvent,
} from "../lib/date-time-picker-event";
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
  recurrence?: RecurrenceRule | null;
  onCommitRecurrence?: (next: RecurrenceRule | null) => void;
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

type BooleanStateAction = boolean | ((current: boolean) => boolean);

interface DateSheetDisclosureState {
  open: boolean;
  timeOpen: boolean;
  repeatOpen: boolean;
  androidDatePickerOpen: boolean;
}

function applyBooleanStateAction(
  current: boolean,
  next: BooleanStateAction,
): boolean {
  return typeof next === "function" ? next(current) : next;
}

function initialDateSheetDisclosureState(
  open: boolean,
): DateSheetDisclosureState {
  return {
    open,
    timeOpen: false,
    repeatOpen: false,
    androidDatePickerOpen: open && Platform.OS === "android",
  };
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
        onChangeText={(next) => {
          setDraft(next);
          const selected = parseTimeInputValue(value, next);
          if (selected) onChange({ type: "set" }, selected);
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

  const [disclosureState, setDisclosureState] = useState(() =>
    initialDateSheetDisclosureState(open),
  );

  if (disclosureState.open !== open) {
    setDisclosureState(initialDateSheetDisclosureState(open));
  }

  const { timeOpen, repeatOpen, androidDatePickerOpen } = disclosureState;

  function setTimeOpen(next: BooleanStateAction) {
    setDisclosureState((current) => ({
      ...current,
      timeOpen: applyBooleanStateAction(current.timeOpen, next),
    }));
  }

  function setRepeatOpen(next: BooleanStateAction) {
    setDisclosureState((current) => ({
      ...current,
      repeatOpen: applyBooleanStateAction(current.repeatOpen, next),
    }));
  }

  function setAndroidDatePickerOpen(next: BooleanStateAction) {
    setDisclosureState((current) => ({
      ...current,
      androidDatePickerOpen: applyBooleanStateAction(
        current.androidDatePickerOpen,
        next,
      ),
    }));
  }

  // The non-Android inline calendar can't represent null: its `value` falls
  // back to today, so tapping today may not fire onChange. Android uses a
  // native modal and should not commit anything on cancel.
  useEffect(() => {
    if (open && value == null && Platform.OS !== "android") {
      onCommitDate(endOfDay(new Date()));
    }
  }, [open, value, onCommitDate]);

  const includeTime = value ? !isEndOfDay(value) : false;
  const showRecurrence = onCommitRecurrence != null;
  const recurrenceOptions = useMemo(
    () => [
      { value: null, label: t("mobile.date.none") },
      ...(Object.keys(RECURRENCE_LABEL_KEYS) as RecurrenceRule[]).map(
        (rule) => ({
          value: rule,
          label: t(RECURRENCE_LABEL_KEYS[rule]),
        }),
      ),
    ],
    [t],
  );
  const selectedRecurrenceLabel =
    recurrenceOptions.find((o) => o.value === (recurrence ?? null))?.label ??
    t("mobile.date.none");

  function pick(p: QuickPick) {
    onCommitDate(p.date());
    onClose();
  }

  function handleDateChange(event: unknown, selected?: Date) {
    if (Platform.OS === "android") {
      if (shouldCloseAndroidDateTimePickerEvent(event)) {
        setAndroidDatePickerOpen(false);
      }
      if (!shouldCommitAndroidDateTimePickerEvent(event)) return;
    }
    if (!selected) return;
    if (includeTime && value) {
      const d = new Date(selected);
      d.setHours(value.getHours(), value.getMinutes(), 0, 0);
      if (Platform.OS === "android") setAndroidDatePickerOpen(false);
      onCommitDate(d);
      return;
    }
    // endOfDay overwrites the time, so the startOfDay step was a no-op.
    if (Platform.OS === "android") setAndroidDatePickerOpen(false);
    onCommitDate(endOfDay(selected));
  }

  function handleTimeChange(event: unknown, selected?: Date) {
    if (Platform.OS === "android") {
      if (shouldCloseAndroidDateTimePickerEvent(event)) setTimeOpen(false);
      if (!shouldCommitAndroidDateTimePickerEvent(event)) return;
    }
    if (!selected || !value) return;
    const d = new Date(value);
    d.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
    if (Platform.OS === "android") setTimeOpen(false);
    onCommitDate(d);
  }

  function addTime() {
    const base = value ?? new Date();
    const d = new Date(base);
    if (isEndOfDay(d)) d.setHours(9, 0, 0, 0);
    onCommitDate(d);
    setTimeOpen(true);
  }

  function clearTime() {
    if (!value) return;
    onCommitDate(endOfDay(value));
    setTimeOpen(false);
  }

  const activeQuickKey = useMemo(() => {
    return QUICK_PICKS.find((p) => isQuickPickMatch(p, value))?.key ?? null;
  }, [value]);

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.92}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("mobile.date.title")}
        </Text>
        <Pressable onPress={onClose} hitSlop={8}>
          <Text className="text-primary text-base font-medium">
            {t("mobile.common.done")}
          </Text>
        </Pressable>
      </View>

      <ScrollView
        style={{ flexShrink: 1 }}
        keyboardShouldPersistTaps="handled"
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

        <View
          className="border-t border-border"
          style={
            theme ? { backgroundColor: theme.colors.background } : undefined
          }
        >
          {Platform.OS === "android" && !androidDatePickerOpen ? (
            <Pressable
              onPress={() => setAndroidDatePickerOpen(true)}
              className="flex-row items-center justify-between px-4 py-3 active:opacity-70"
            >
              <View className="flex-row items-center gap-2">
                <UiIcon as={Calendar} className="text-muted-foreground" size={16} />
                <Text className="text-muted-foreground text-sm">
                  {t("mobile.date.title")}
                </Text>
              </View>
              <View className="flex-row items-center gap-2">
                <Text
                  className={
                    value
                      ? "text-foreground text-sm"
                      : "text-muted-foreground text-sm"
                  }
                >
                  {value
                    ? formatDatePickerRowValue(value, locale)
                    : t("mobile.date.none")}
                </Text>
                <UiIcon as={ChevronRight} className="text-muted-foreground" size={14} />
              </View>
            </Pressable>
          ) : (
            <ThemedDateTimePicker
              theme={theme}
              value={value ?? new Date()}
              mode="date"
              iosDisplay="inline"
              androidDisplay="default"
              onChange={handleDateChange}
            />
          )}
        </View>

        {value && (
          <View className="border-t border-border px-4 py-3">
            <Pressable
              onPress={() => (includeTime ? setTimeOpen((o) => !o) : addTime())}
              className="flex-row items-center justify-between active:opacity-70"
            >
              <View className="flex-row items-center gap-2">
                <UiIcon as={Clock} className="text-muted-foreground" size={16} />
                <Text className="text-muted-foreground text-sm">
                  {t("mobile.date.time")}
                </Text>
              </View>
              <View className="flex-row items-center gap-2">
                <Text
                  className={
                    includeTime
                      ? "text-foreground text-sm"
                      : "text-muted-foreground text-sm"
                  }
                >
                  {includeTime
                    ? formatTaskDatePickerTime(value, locale)
                    : t("mobile.date.none")}
                </Text>
                {includeTime ? (
                  <Pressable onPress={clearTime} hitSlop={8}>
                    <UiIcon as={X} className="text-muted-foreground" size={14} />
                  </Pressable>
                ) : (
                  <UiIcon as={ChevronRight} className="text-muted-foreground" size={14} />
                )}
              </View>
            </Pressable>
            {includeTime && timeOpen && (
              <View
                className="mt-1"
                style={
                  theme ? { backgroundColor: theme.colors.background } : undefined
                }
              >
                <ThemedDateTimePicker
                  theme={theme}
                  value={value}
                  mode="time"
                  iosDisplay="spinner"
                  androidDisplay="spinner"
                  onChange={handleTimeChange}
                />
              </View>
            )}
          </View>
        )}

        {value && showRecurrence && (
          <View className="border-t border-border">
            <Pressable
              onPress={() => setRepeatOpen((o) => !o)}
              className="flex-row items-center justify-between px-4 py-3 active:opacity-70"
            >
              <View className="flex-row items-center gap-2">
                <UiIcon as={Repeat} className="text-muted-foreground" size={16} />
                <Text className="text-muted-foreground text-sm">
                  {t("mobile.date.repeat")}
                </Text>
              </View>
              <View className="flex-row items-center gap-2">
                <Text className="text-foreground text-sm">
                  {selectedRecurrenceLabel}
                </Text>
                {repeatOpen ? (
                  <UiIcon as={ChevronDown} className="text-muted-foreground" size={14} />
                ) : (
                  <UiIcon as={ChevronRight} className="text-muted-foreground" size={14} />
                )}
              </View>
            </Pressable>
            {repeatOpen && (
              <View className="border-t border-border">
                {recurrenceOptions.map((opt) => {
                  const selected = (recurrence ?? null) === opt.value;
                  return (
                    <Pressable
                      key={opt.value ?? "none"}
                      onPress={() => {
                        onCommitRecurrence?.(opt.value);
                        setRepeatOpen(false);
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
