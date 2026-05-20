import {
  RECURRENCE_LABELS,
  type RecurrenceRule,
} from "@liaoran/shared/task-input/parse-task-input";
import {
  addDays,
  endOfDay,
  isEndOfDay,
} from "@liaoran/shared/util/date";
import DateTimePicker from "@react-native-community/datetimepicker";
import {
  Calendar,
  Check,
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
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { BottomSheet } from "./bottom-sheet";
import { useTheme } from "../styles/themes/use-theme-colors";
import { STATUS_COLORS } from "../styles/themes/colors";

export type { RecurrenceRule } from "@liaoran/shared/task-input/parse-task-input";

interface DateSheetProps {
  open: boolean;
  value: Date | null;
  onCommitDate: (next: Date | null) => void;
  recurrence?: RecurrenceRule | null;
  onCommitRecurrence?: (next: RecurrenceRule | null) => void;
  onClose: () => void;
}

const RECURRENCE_OPTIONS: { value: RecurrenceRule | null; label: string }[] = [
  { value: null, label: "None" },
  ...(Object.entries(RECURRENCE_LABELS) as [RecurrenceRule, string][]).map(
    ([value, label]) => ({ value, label }),
  ),
];

function isSameDay(a: Date | null, b: Date | null): boolean {
  if (!a || !b) return false;
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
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
  label: string;
  icon: LucideIcon;
  color: string;
  date: () => Date | null;
}

const QUICK_PICKS: QuickPick[] = [
  {
    key: "today",
    label: "Today",
    icon: Calendar,
    color: STATUS_COLORS.success.fg,
    date: () => endOfDay(new Date()),
  },
  {
    key: "tomorrow",
    label: "Tomorrow",
    icon: Sunrise,
    color: STATUS_COLORS.warning.fg,
    date: () => endOfDay(addDays(new Date(), 1)),
  },
  {
    key: "weekend",
    label: "This weekend",
    icon: Sun,
    color: STATUS_COLORS.accent.fg,
    date: () => nextWeekday(new Date(), 6, true),
  },
  {
    key: "nextweek",
    label: "Next week",
    icon: Calendar,
    color: STATUS_COLORS.info.fg,
    date: () => nextWeekday(new Date(), 1, false),
  },
  {
    key: "none",
    label: "No date",
    icon: X,
    color: STATUS_COLORS.neutral.fg,
    date: () => null,
  },
];

function recurrenceLabel(rule: RecurrenceRule | null): string {
  return RECURRENCE_OPTIONS.find((o) => o.value === rule)?.label ?? "None";
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function isQuickPickMatch(pick: QuickPick, value: Date | null): boolean {
  if (pick.key === "none") return value == null;
  const target = pick.date();
  return isSameDay(target, value);
}

export function DateSheet({
  open,
  value,
  onCommitDate,
  recurrence,
  onCommitRecurrence,
  onClose,
}: DateSheetProps) {

  const theme = useTheme();
  const c = theme.colors;
  const [timeOpen, setTimeOpen] = useState(false);
  const [repeatOpen, setRepeatOpen] = useState(false);

  // Collapse the disclosures every time the sheet re-opens so a stale
  // open state from a prior task doesn't bleed in.
  // The native inline calendar can't represent null — its `value` falls
  // back to `new Date()`, which makes today look already-selected, and
  // tapping today is a no-op (no onChange). Pre-commit today on open so
  // any tap — including a re-tap on today — flows through the normal
  // change path.
  // biome-ignore lint/correctness/useExhaustiveDependencies: open-transition only; value/onCommitDate read fresh inside
  useEffect(() => {
    if (open) {
      setTimeOpen(false);
      setRepeatOpen(false);
      if (value == null) onCommitDate(endOfDay(new Date()));
    }
  }, [open]);

  const includeTime = value ? !isEndOfDay(value) : false;
  const showRecurrence = onCommitRecurrence != null;

  function pick(p: QuickPick) {
    onCommitDate(p.date());
    onClose();
  }

  function handleDateChange(_: unknown, selected?: Date) {
    if (!selected) return;
    if (includeTime && value) {
      const d = new Date(selected);
      d.setHours(value.getHours(), value.getMinutes(), 0, 0);
      onCommitDate(d);
      return;
    }
    // endOfDay overwrites the time, so the startOfDay step was a no-op.
    onCommitDate(endOfDay(selected));
  }

  function handleTimeChange(_: unknown, selected?: Date) {
    if (!selected || !value) return;
    const d = new Date(value);
    d.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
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
          <X color={c.mutedForeground} size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">Date</Text>
        <Pressable onPress={onClose} hitSlop={8}>
          <Text className="text-primary text-base font-medium">Done</Text>
        </Pressable>
      </View>

      <ScrollView
        style={{ flexShrink: 1 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="px-4 py-3 flex-row flex-wrap gap-2">
          {QUICK_PICKS.map((p) => {
            const active = activeQuickKey === p.key;
            const Icon = p.icon;
            return (
              <Pressable
                key={p.key}
                onPress={() => pick(p)}
                className="flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-70"
                style={{
                  borderWidth: 1,
                  borderColor: active ? p.color : c.border,
                  backgroundColor: active ? `${p.color}1a` : c.card,
                }}
              >
                <Icon color={active ? p.color : c.mutedForeground} size={14} />
                <Text
                  className="text-sm"
                  style={{ color: active ? p.color : c.foreground }}
                >
                  {p.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View className="border-t border-border">
          <DateTimePicker
            value={value ?? new Date()}
            mode="date"
            display={Platform.OS === "ios" ? "inline" : "default"}
            onChange={handleDateChange}
            themeVariant={theme.datePickerVariant}
          />
        </View>

        {value && (
          <View className="border-t border-border px-4 py-3">
            <Pressable
              onPress={() => (includeTime ? setTimeOpen((o) => !o) : addTime())}
              className="flex-row items-center justify-between active:opacity-70"
            >
              <View className="flex-row items-center gap-2">
                <Clock color={c.mutedForeground} size={16} />
                <Text className="text-muted-foreground text-sm">Time</Text>
              </View>
              <View className="flex-row items-center gap-2">
                <Text
                  className={
                    includeTime
                      ? "text-foreground text-sm"
                      : "text-muted-foreground text-sm"
                  }
                >
                  {includeTime ? formatTime(value) : "None"}
                </Text>
                {includeTime ? (
                  <Pressable onPress={clearTime} hitSlop={8}>
                    <X color={c.mutedForeground} size={14} />
                  </Pressable>
                ) : (
                  <ChevronRight color={c.mutedForeground} size={14} />
                )}
              </View>
            </Pressable>
            {includeTime && timeOpen && (
              <View className="mt-1">
                <DateTimePicker
                  value={value}
                  mode="time"
                  display="spinner"
                  onChange={handleTimeChange}
                  themeVariant={theme.datePickerVariant}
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
                <Repeat color={c.mutedForeground} size={16} />
                <Text className="text-muted-foreground text-sm">Repeat</Text>
              </View>
              <View className="flex-row items-center gap-2">
                <Text className="text-foreground text-sm">
                  {recurrenceLabel(recurrence ?? null)}
                </Text>
                {repeatOpen ? (
                  <ChevronDown color={c.mutedForeground} size={14} />
                ) : (
                  <ChevronRight color={c.mutedForeground} size={14} />
                )}
              </View>
            </Pressable>
            {repeatOpen && (
              <View className="border-t border-border">
                {RECURRENCE_OPTIONS.map((opt) => {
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
                      {selected && <Check color={c.primary} size={18} />}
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
