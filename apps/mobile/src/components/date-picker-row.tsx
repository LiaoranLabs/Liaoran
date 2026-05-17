import { router } from "expo-router";
import { Calendar, X } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { setDatePickerSession } from "../lib/date-picker-channel";

export type RecurrenceRule = "daily" | "weekly" | "monthly" | "yearly";

interface DatePickerRowProps {
  label: string;
  value: Date | null | undefined;
  onChange: (next: Date | null) => void;
  recurrence?: RecurrenceRule | null;
  onRecurrenceChange?: (next: RecurrenceRule | null) => void;
}

function isEndOfDay(d: Date): boolean {
  return d.getHours() === 23 && d.getMinutes() === 59 && d.getSeconds() === 59;
}

function formatDate(d: Date | null | undefined): string {
  if (!d) return "—";
  const datePart = d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
  if (isEndOfDay(d)) return datePart;
  const timePart = d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${datePart} · ${timePart}`;
}

export function DatePickerRow({
  label,
  value,
  onChange,
  recurrence,
  onRecurrenceChange,
}: DatePickerRowProps) {
  function open() {
    // Stash callbacks + initial state in the singleton channel, then
    // navigate to the formSheet route. iOS native sheet gestures
    // (drag to dismiss, snap detents) come for free; the route reads
    // the session on mount.
    setDatePickerSession({
      initialDate: value ?? null,
      initialRecurrence: recurrence ?? null,
      showRecurrence: !!onRecurrenceChange,
      onCommitDate: onChange,
      onCommitRecurrence: onRecurrenceChange,
    });
    router.push("/picker/date");
  }

  return (
    <View className="flex-row items-center px-4 py-3 border-b border-border">
      <Calendar color="#8a8f98" size={18} />
      <Text className="text-muted-foreground text-sm ml-3 w-20">{label}</Text>
      <Pressable onPress={open} className="flex-1 flex-row items-center">
        <Text className="text-foreground text-base flex-1">
          {formatDate(value)}
        </Text>
      </Pressable>
      {value && (
        <Pressable onPress={() => onChange(null)} hitSlop={8} className="ml-2">
          <X color="#8a8f98" size={18} />
        </Pressable>
      )}
    </View>
  );
}
