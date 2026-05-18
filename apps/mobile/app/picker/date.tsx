import DateTimePicker from "@react-native-community/datetimepicker";
import { router } from "expo-router";
import { Check, Clock, Repeat } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { RecurrenceRule } from "../../src/components/date-picker-row";
import {
  getDatePickerSession,
  setDatePickerSession,
} from "../../src/lib/date-picker-channel";

const RECURRENCE_OPTIONS: { value: RecurrenceRule | null; label: string }[] = [
  { value: null, label: "None" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

function recurrenceLabel(rule: RecurrenceRule | null): string {
  return RECURRENCE_OPTIONS.find((o) => o.value === rule)?.label ?? "None";
}

function isEndOfDay(d: Date): boolean {
  return d.getHours() === 23 && d.getMinutes() === 59 && d.getSeconds() === 59;
}

function withEndOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(23, 59, 59, 999);
  return out;
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function DatePickerRoute() {
  // Session is set by whoever pushed this route (DatePickerRow). If
  // it's missing — direct nav, hot reload — just bounce back.
  const session = getDatePickerSession();

  const [date, setDate] = useState<Date | null>(session?.initialDate ?? null);
  const [recurrence, setRecurrence] = useState<RecurrenceRule | null>(
    session?.initialRecurrence ?? null,
  );
  const [timeOpen, setTimeOpen] = useState(false);
  const [repeatOpen, setRepeatOpen] = useState(false);

  // Clear the session slot on unmount so a stale callback can't fire
  // against a previous opener.
  useEffect(
    () => () => {
      setDatePickerSession(null);
    },
    [],
  );

  useEffect(() => {
    if (!session) router.back();
  }, [session]);

  // iOS UIDatePicker fires onChange via UIControlEventValueChanged —
  // tapping the day that's already highlighted (today, when nothing's
  // scheduled yet) doesn't emit. Align state with the picker's visible
  // default so the user's first tap on any day — including today —
  // registers as a commit.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (session && session.initialDate == null) {
      const today = withEndOfDay(new Date());
      setDate(today);
      session.onCommitDate(today);
    }
  }, []);

  if (!session) return null;

  const includeTime = date ? !isEndOfDay(date) : false;

  function commitDate(next: Date | null) {
    setDate(next);
    session?.onCommitDate(next);
  }

  function commitRecurrence(next: RecurrenceRule | null) {
    setRecurrence(next);
    session?.onCommitRecurrence?.(next);
    setRepeatOpen(false);
  }

  function handleDateChange(_: unknown, selectedDate?: Date) {
    if (!selectedDate) return;
    if (includeTime && date) {
      const d = new Date(selectedDate);
      d.setHours(date.getHours(), date.getMinutes(), 0, 0);
      commitDate(d);
      return;
    }
    commitDate(withEndOfDay(selectedDate));
  }

  function handleTimeChange(_: unknown, selectedTime?: Date) {
    if (!selectedTime || !date) return;
    const d = new Date(date);
    d.setHours(selectedTime.getHours(), selectedTime.getMinutes(), 0, 0);
    commitDate(d);
  }

  function addTime() {
    const base = date ?? new Date();
    const d = new Date(base);
    if (isEndOfDay(d)) d.setHours(9, 0, 0, 0);
    commitDate(d);
    setTimeOpen(true);
  }

  function clearTime() {
    if (!date) return;
    commitDate(withEndOfDay(date));
    setTimeOpen(false);
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["bottom"]}>
      <View className="flex-row justify-end px-4 py-3 border-b border-border">
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <Text className="text-primary text-base font-medium">Done</Text>
        </Pressable>
      </View>
      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
        {Platform.OS === "ios" && (
          <DateTimePicker
            value={date ?? new Date()}
            mode="date"
            display="inline"
            onChange={handleDateChange}
            themeVariant="dark"
          />
        )}
        {Platform.OS === "android" && (
          <DateTimePicker
            value={date ?? new Date()}
            mode="date"
            onChange={handleDateChange}
          />
        )}
        {date && (
          <View className="border-t border-border px-4 py-3">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-2">
                <Clock color="#8a8f98" size={16} />
                <Text className="text-muted-foreground text-sm">Time</Text>
              </View>
              <View
                className="flex-row items-center gap-2"
                style={{ height: 34 }}
              >
                {includeTime ? (
                  <Pressable
                    onPress={() => setTimeOpen((o) => !o)}
                    style={{ height: 34 }}
                    className="items-center justify-center rounded-md border border-border bg-card px-3 active:bg-muted/20"
                  >
                    <Text className="text-foreground text-sm">
                      {formatTime(date)}
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={addTime}
                    style={{ height: 34 }}
                    className="items-center justify-center rounded-md border border-border bg-card px-3 active:bg-muted/20"
                  >
                    <Text className="text-muted-foreground text-sm">None</Text>
                  </Pressable>
                )}
              </View>
            </View>
            {includeTime && timeOpen && (
              <View className="mt-1">
                <DateTimePicker
                  value={date}
                  mode="time"
                  display="spinner"
                  onChange={handleTimeChange}
                  themeVariant="dark"
                />
                <View className="flex-row justify-between">
                  <Pressable
                    onPress={clearTime}
                    hitSlop={8}
                    className="px-2 py-1"
                  >
                    <Text className="text-destructive text-sm">Clear</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setTimeOpen(false)}
                    hitSlop={8}
                    className="px-2 py-1"
                  >
                    <Text className="text-primary text-sm font-medium">
                      Done
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}
          </View>
        )}
        {date && session.showRecurrence && (
          <>
            <View className="flex-row items-center justify-between px-4 py-3 border-t border-border">
              <View className="flex-row items-center gap-2">
                <Repeat color="#8a8f98" size={16} />
                <Text className="text-muted-foreground text-sm">Repeat</Text>
              </View>
              <Pressable
                onPress={() => setRepeatOpen((o) => !o)}
                style={{ height: 34 }}
                className="items-center justify-center rounded-md border border-border bg-card px-3 active:bg-muted/20"
              >
                <Text className="text-foreground text-sm">
                  {recurrenceLabel(recurrence)}
                </Text>
              </Pressable>
            </View>
            {repeatOpen && (
              <View className="border-t border-border">
                {RECURRENCE_OPTIONS.map((opt) => {
                  const selected = (recurrence ?? null) === opt.value;
                  return (
                    <Pressable
                      key={opt.value ?? "none"}
                      onPress={() => commitRecurrence(opt.value)}
                      className="flex-row items-center px-4 py-3 active:bg-muted/20"
                    >
                      <Text className="text-foreground text-base flex-1">
                        {opt.label}
                      </Text>
                      {selected && <Check color="#5e6ad2" size={18} />}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
