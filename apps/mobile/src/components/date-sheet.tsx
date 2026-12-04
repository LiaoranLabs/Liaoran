import {
  changeTaskRecurrence,
  taskScheduleForDevice,
  taskScheduleFromPicker,
  taskSchedulePickerDate,
  taskScheduleTime,
  type TaskAutomationSchedule,
  type TaskTrigger,
  getTaskEventTrigger,
  taskEventScheduleChange,
  type TaskScheduleChange,
  formatRecurrenceLabel,
  HOURLY_RECURRENCE,
  isHourlyRecurrence,
  type TaskRecurrence,
} from "@liaoran/shared";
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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { BottomSheet } from "./bottom-sheet";
import { TaskEventPicker } from "./task-event-picker";
import type { RunNowOption } from "@liaoran/shared";
import { TaskAlarmSwitch } from "./task-alarm-switch";
import { Icon as UiIcon } from "./ui/icon";
import { formatTaskDatePickerDate } from "@liaoran/shared/util/date-display";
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
  schedule: TaskAutomationSchedule & { alarmEnabled?: boolean | null };
  onCommitSchedule: (next: TaskScheduleChange) => void;

  recurrence?: TaskRecurrence | null;
  supportsRecurrence?: boolean;
  supportsTaskEvents?: boolean;
  runNow?: RunNowOption;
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
  date: (today: Date) => Date | null;
}

const QUICK_PICKS: QuickPick[] = [
  {
    key: "today",
    labelKey: "mobile.date.today",
    icon: Calendar,
    tone: "success",
    date: (today) => endOfDay(today),
  },
  {
    key: "tomorrow",
    labelKey: "mobile.date.tomorrow",
    icon: Sunrise,
    tone: "warning",
    date: (today) => endOfDay(addDays(today, 1)),
  },
  {
    key: "weekend",
    labelKey: "mobile.date.thisWeekend",
    icon: Sun,
    tone: "thinking",
    date: (today) => nextWeekday(today, 6, true),
  },
  {
    key: "nextweek",
    labelKey: "mobile.date.nextWeek",
    icon: Calendar,
    tone: "info",
    date: (today) => nextWeekday(today, 1, false),
  },
  {
    key: "none",
    labelKey: "mobile.date.noDate",
    icon: X,
    tone: "neutral",
    date: () => null,
  },
];

function isQuickPickMatch(
  pick: QuickPick,
  value: Date | null,
  today: Date,
): boolean {
  if (pick.key === "none") return value == null;
  const target = pick.date(today);
  return isSameDay(target, value);
}

interface ThemedPickerProps {
  theme?: Theme;
  value: Date;
  mode: "date" | "time";
  time?: string | null;
  iosDisplay: "inline" | "spinner";
  androidDisplay?: "default" | "spinner";
  onChange: (event: unknown, selected?: Date) => void;
  onConfirm?: () => void;
}

function ThemedDateTimePicker({
  theme,
  value,
  mode,
  time,
  iosDisplay,
  androidDisplay = "default",
  onChange,
  onConfirm,
}: ThemedPickerProps) {
  const { t } = useI18n();
  // Keep time wheels independent of the device's DST rules for the selected day.
  const hours = time ? Number(time.slice(0, 2)) : value.getHours();
  const minutes = time ? Number(time.slice(3)) : value.getMinutes();
  const clockValue = new Date(Date.UTC(2000, 0, 15, hours, minutes));
  function handleNativeChange(event: unknown, selected?: Date): void {
    if (mode !== "time" || !selected) return onChange(event, selected);
    onChange(
      event,
      new Date(2000, 0, 15, selected.getUTCHours(), selected.getUTCMinutes()),
    );
  }
  if (Platform.OS === "web") {
    return mode === "date" ? (
      <WebDatePicker value={value} onChange={onChange} />
    ) : (
      <WebTimePicker
        value={new Date(2000, 0, 15, hours, minutes)}
        onChange={onChange}
        onConfirm={onConfirm}
      />
    );
  }

  const colors = theme?.colors;
  const pickerKey = `${mode}-${theme?.name ?? "default"}`;
  const nativeProps = {
    value: mode === "time" ? clockValue : value,
    timeZoneName: mode === "time" ? "UTC" : undefined,
    mode,
    onChange: handleNativeChange,
    style: colors ? { backgroundColor: colors.background } : undefined,
  };

  if (Platform.OS === "ios") {
    return (
      <DateTimePicker
        key={pickerKey}
        {...nativeProps}
        display={iosDisplay}
        themeVariant={theme?.datePickerVariant}
        accentColor={colors?.primary}
        textColor={colors?.foreground}
      />
    );
  }

  return (
    <DateTimePicker
      key={pickerKey}
      {...nativeProps}
      display={androidDisplay}
      positiveButton={{
        label: mode === "time" ? t("mobile.date.confirmTime") : undefined,
        textColor: colors?.primary,
      }}
      negativeButton={{ textColor: colors?.mutedForeground }}
      neutralButton={{ textColor: colors?.mutedForeground }}
    />
  );
}

interface DisclosureRowProps {
  icon: LucideIcon;
  label: string;
  value: string;
  valueMuted?: boolean;
  expanded?: boolean;
  confirming?: boolean;
  onPress: () => void;
  onClear?: () => void;
  clearLabel?: string;
}

function DisclosureRow({
  icon,
  label,
  value,
  valueMuted,
  expanded = false,
  confirming = false,
  onPress,
  onClear,
  clearLabel,
}: DisclosureRowProps) {
  return (
    <View className="min-h-14 flex-row items-center">
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: value }}
        accessibilityState={{ expanded }}
        className="min-h-14 flex-1 flex-row items-center gap-3 px-4 py-4 active:bg-muted"
      >
        <UiIcon as={icon} className="text-muted-foreground" size={20} />
        <Text className="flex-1 text-foreground text-base font-medium">
          {label}
        </Text>
        <Text
          numberOfLines={1}
          className={cn(
            "max-w-[50%] text-base",
            valueMuted
              ? "text-muted-foreground"
              : "text-foreground",
          )}
        >
          {value}
        </Text>
        <UiIcon
          as={confirming ? Check : expanded ? ChevronDown : ChevronRight}
          className={confirming ? "text-primary" : "text-muted-foreground"}
          size={18}
        />
      </Pressable>
      {onClear && (
        <Pressable
          onPress={onClear}
          accessibilityRole="button"
          accessibilityLabel={clearLabel}
          className="mr-2 h-11 w-11 items-center justify-center rounded-xl active:bg-muted"
        >
          <UiIcon as={X} className="text-muted-foreground" size={18} />
        </Pressable>
      )}
    </View>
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
          className="h-9 w-9 items-center justify-center rounded-full active:bg-muted"
          hitSlop={6}
        >
          <UiIcon
            as={ChevronLeft}
            className="text-muted-foreground"
            size={18}
          />
        </Pressable>
        <Text className="text-foreground text-sm font-semibold">
          {monthLabel}
        </Text>
        <Pressable
          onPress={() => setVisibleMonth((prev) => addMonths(prev, 1))}
          className="h-9 w-9 items-center justify-center rounded-full active:bg-muted"
          hitSlop={6}
        >
          <UiIcon
            as={ChevronRight}
            className="text-muted-foreground"
            size={18}
          />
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
        <View key={week[0]?.toISOString()} className="flex-row">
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
  onConfirm,
}: {
  value: Date;
  onChange: (event: unknown, selected?: Date) => void;
  onConfirm?: () => void;
}) {
  const [draft, setDraft] = useState(() => formatTimeInputValue(value));

  useEffect(() => {
    setDraft(formatTimeInputValue(value));
  }, [value]);

  return (
    <View className="px-4 pb-3">
      <TextInput
        value={draft}
        onChangeText={(raw) => {
          setDraft(raw);
          const selected = parseTimeInputValue(value, raw);
          if (selected) onChange({ type: "set" }, selected);
        }}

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
        returnKeyType="done"
        onSubmitEditing={onConfirm}
        className="min-h-12 rounded-md border border-border bg-card px-4 py-3 text-foreground text-base"
      />
    </View>
  );
}

export function DateSheet(props: DateSheetProps) {
  return (
    <ThemeConsumer>
      {(context) => <ThemedDateSheet {...props} theme={context?.theme} />}
    </ThemeConsumer>
  );
}

function ThemedDateSheet({
  open,
  value: rawValue,
  schedule,
  onCommitSchedule,
  recurrence,
  supportsRecurrence = true,
  supportsTaskEvents = false,
  runNow,
  onClose,
  theme,
}: DateSheetProps & { theme?: Theme }) {
  const { t, locale } = useI18n();
  const localSchedule = taskScheduleForDevice({
    ...schedule,
    dueDate: rawValue,
  });
  const value = taskSchedulePickerDate(localSchedule);
  const { time: initialTime, timezone } = localSchedule;

  const [disclosureState, setDisclosureState] =
    useState<DateSheetDisclosureState>(() => ({ open, openSection: null }));

  const [draftState, setDraftState] = useState<{
    forOpen: boolean;
    value: Date | null;
    recurrence: TaskRecurrence | null;
    dateDirty: boolean;
    recurrenceDirty: boolean;
    time: string | null;
    alarmEnabled: boolean;
    alarmDirty: boolean;
    trigger: TaskTrigger | null;
    triggerDirty: boolean;
  }>(() => ({
    forOpen: open,
    time: initialTime,
    value: value ?? null,
    recurrence: recurrence ?? null,
    dateDirty: false,
    recurrenceDirty: false,
    alarmEnabled: schedule.alarmEnabled ?? false,
    alarmDirty: false,
    trigger: getTaskEventTrigger(schedule.trigger),
    triggerDirty: false,
  }));

  if (disclosureState.open !== open) {
    setDisclosureState({ open, openSection: null });
  }
  if (draftState.forOpen !== open) {
    setDraftState({
      forOpen: open,
      time: initialTime,
      value: value ?? null,
      recurrence: recurrence ?? null,
      dateDirty: false,
      recurrenceDirty: false,
      alarmEnabled: schedule.alarmEnabled ?? false,
      alarmDirty: false,
      trigger: getTaskEventTrigger(schedule.trigger),
      triggerDirty: false,
    });
  }
  const draftValue = draftState.value;
  const activeTrigger = draftState.trigger;
  const canConfigureTaskEvents =
    supportsTaskEvents || !!getTaskEventTrigger(schedule.trigger);
  const clearTrigger = canConfigureTaskEvents ? { trigger: null } : {};
  const today = endOfDay(new Date());

  const draftRef = useRef(draftState);
  draftRef.current = draftState;

  function setDraftDate(
    next: Date | null,
    time = taskScheduleTime({ dueDate: next }),
  ) {
    setDraftState((d) => ({
      ...d, value: next, time, dateDirty: true,
      alarmEnabled: next && time ? d.alarmEnabled : false,
    }));
  }

  function setDraftRecurrence(next: TaskRecurrence | null) {
    setDraftState((d) => ({ ...d, recurrence: next, recurrenceDirty: true }));
  }

  function commitAndClose(override?: { value?: Date | null }) {
    const d = draftRef.current;
    const hasOverride = !!override && "value" in override;
    const finalValue = hasOverride ? (override.value ?? null) : d.value;
    if (d.trigger) {
      if (d.triggerDirty) onCommitSchedule(taskEventScheduleChange(d.trigger.event));
    } else if (d.dateDirty || hasOverride || (d.alarmDirty && !schedule.timezone)) {
      const time = hasOverride
        ? taskScheduleTime({ dueDate: finalValue })
        : d.time;
      onCommitSchedule({
        ...taskScheduleFromPicker(finalValue, timezone, time),
        recurrence: finalValue ? d.recurrence : null,
        alarmEnabled: !!finalValue && time != null && d.alarmEnabled,
        ...clearTrigger,
      });
    } else if (d.recurrenceDirty || d.alarmDirty) {
      onCommitSchedule({
        ...changeTaskRecurrence({ ...schedule, dueDate: rawValue }, d.recurrence),
        alarmEnabled: d.alarmEnabled,
        ...clearTrigger,
      });
    } else if (d.triggerDirty) {
      onCommitSchedule(taskEventScheduleChange(null));
    }
    onClose();
  }

  const { openSection } = disclosureState;
  const dateOpen = openSection === "date";
  const timeOpen = openSection === "time";
  const repeatOpen = openSection === "repeat";

  const setOpenSection = useCallback((next: DateSheetSection | null) => {
    setDisclosureState((current) =>
      current.openSection === next
        ? current
        : { ...current, openSection: next },
    );
  }, []);

  const confirmTime = useCallback(() => {
    Keyboard.dismiss();
    setOpenSection(null);
  }, [setOpenSection]);

  const scrollRef = useRef<ScrollViewInstance>(null);
  const timeSectionY = useRef(0);
  const timeKeyboardVisible = useRef(false);
  const revealTime = useCallback(() => {
    if (timeKeyboardVisible.current) {
      scrollRef.current?.scrollTo({ y: timeSectionY.current, animated: false });
    }
  }, []);

  useEffect(() => {
    if (Platform.OS !== "ios" || !open || !timeOpen) return;
    // UIDatePicker's native text field isn't a React Native TextInput, so the
    // ScrollView cannot automatically reveal it when the sheet shrinks.
    timeKeyboardVisible.current = Keyboard.isVisible();
    revealTime();
    const show = Keyboard.addListener("keyboardDidShow", () => {
      timeKeyboardVisible.current = true;
      revealTime();
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      timeKeyboardVisible.current = false;
    });
    return () => {
      timeKeyboardVisible.current = false;
      show.remove();
      hide.remove();
    };
  }, [open, timeOpen, revealTime]);

  useEffect(() => {
    if (open && Platform.OS !== "android" && draftValue == null) {
      setDraftState((d) =>
        d.value == null ? { ...d, value: endOfDay(new Date()) } : d,
      );
    }
  }, [open, draftValue]);

  const includeTime = draftValue != null && draftState.time != null;
  const showRecurrence = supportsRecurrence;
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
    commitAndClose({ value: p.date(today) });
  }

  function handleDateChange(event: unknown, selected?: Date) {
    if (Platform.OS === "android" && !isAndroidPickerSetEvent(event)) {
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
      next = endOfDay(selected);
    }

    setDraftDate(next, draftState.time);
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
    setDraftDate(
      d,
      `${pad2(selected.getHours())}:${pad2(selected.getMinutes())}`,
    );
    if (Platform.OS === "android") setOpenSection(null);
  }

  function addTime() {
    const base = draftValue ?? today;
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

  const activeQuickKey =
    QUICK_PICKS.find((p) => isQuickPickMatch(p, draftValue, today))?.key ??
    null;

  const datePicker = (
    <ThemedDateTimePicker
      theme={theme}
      value={draftValue ?? today}
      mode="date"
      iosDisplay="inline"
      androidDisplay="default"
      onChange={handleDateChange}
    />
  );

  return (
    <BottomSheet
      open={open}
      onClose={() => commitAndClose()}
      nativeSheet
      maxHeightRatio={0.92}
    >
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

      {canConfigureTaskEvents && (
        <TaskEventPicker
          value={activeTrigger?.event ?? null}
          runNow={runNow && {
            ...runNow,
            selected: runNow.selected && !draftState.triggerDirty &&
              !draftState.dateDirty && !draftState.recurrenceDirty,
            onSelect: () => {
              runNow.onSelect();
              onClose();
            },
          }}
          onChange={(event) => {
            setDraftState((draft) => ({
              ...draft,
              trigger: event ? { event, enabled: true } : null,
              triggerDirty: true,
            }));
            setOpenSection(null);
          }}
        />
      )}
      {!activeTrigger && <ScrollView
        ref={scrollRef}
        style={{ flexShrink: 1 }}
        keyboardShouldPersistTaps="handled"
        onLayout={revealTime}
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
                  className={
                    active ? tokenClasses.text : "text-muted-foreground"
                  }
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
          <View className="border-t border-border">
            <DisclosureRow
              icon={Calendar}
              label={t("mobile.date.title")}
              value={
                draftValue
                  ? formatTaskDatePickerDate(draftValue, locale)
                  : t("mobile.date.none")
              }
              valueMuted={!draftValue}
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
            className="border-t border-border"
            onLayout={({ nativeEvent: { layout } }) => {
              timeSectionY.current = layout.y;
              revealTime();
            }}
          >
            <DisclosureRow
              icon={Clock}
              label={t(timeOpen ? "mobile.date.confirmTime" : "mobile.date.time")}
              value={includeTime ? draftState.time! : t("mobile.date.none")}
              valueMuted={!includeTime}
              expanded={timeOpen}
              confirming={timeOpen}
              onClear={includeTime ? clearTime : undefined}
              clearLabel={t("task.detail.clearTime")}
              onPress={() =>
                timeOpen
                  ? confirmTime()
                  : includeTime ? setOpenSection("time") : addTime()
              }
            />
            {includeTime && timeOpen && (
              <View
                className="px-4 pb-4"
                style={
                  theme
                    ? { backgroundColor: theme.colors.background }
                    : undefined
                }
              >
                <ThemedDateTimePicker
                  theme={theme}
                  value={draftValue ?? today}
                  mode="time"
                  time={draftState.time}
                  iosDisplay="spinner"
                  androidDisplay="spinner"
                  onChange={handleTimeChange}
                  onConfirm={confirmTime}
                />
              </View>
            )}
          </View>
        )}

        {includeTime && draftValue && Platform.OS !== "web" && (
          <TaskAlarmSwitch
            key={String(open)}
            value={draftState.alarmEnabled}
            date={draftValue}
            onChange={(alarmEnabled) => setDraftState((d) => ({
              ...d, alarmEnabled, alarmDirty: true,
            }))}
          />
        )}

        {draftValue && showRecurrence && (
          <View className="border-t border-border">
            <DisclosureRow
              icon={Repeat}
              label={t("mobile.date.repeat")}
              value={selectedRecurrenceLabel}
              expanded={repeatOpen}
              onPress={() => setOpenSection(repeatOpen ? null : "repeat")}
            />
            {repeatOpen && (
              <View className="border-t border-border">
                {recurrenceOptions.map((opt) => {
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
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      className="min-h-14 flex-row items-center px-4 py-4 active:bg-muted"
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
      </ScrollView>}
    </BottomSheet>
  );
}
