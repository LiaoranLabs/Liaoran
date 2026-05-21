import { isEndOfDay } from "@liaoran/shared/util/date";
import { Calendar, X } from "lucide-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { DateSheet, type RecurrenceRule } from "./date-sheet";
import { Icon as UiIcon } from "./ui/icon";

export type { RecurrenceRule } from "./date-sheet";

interface DatePickerRowProps {
  label: string;
  value: Date | null | undefined;
  onChange: (next: Date | null) => void;
  recurrence?: RecurrenceRule | null;
  onRecurrenceChange?: (next: RecurrenceRule | null) => void;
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
  const [open, setOpen] = useState(false);
  return (
    <>
      <View className="flex-row items-center px-4 py-3 border-b border-border">
        <UiIcon as={Calendar} className="text-muted-foreground" size={18}  />
        <Text className="text-muted-foreground text-sm ml-3 w-20">{label}</Text>
        <Pressable
          onPress={() => setOpen(true)}
          className="flex-1 flex-row items-center"
        >
          <Text className="text-foreground text-base flex-1">
            {formatDate(value)}
          </Text>
        </Pressable>
        {value && (
          <Pressable onPress={() => onChange(null)} hitSlop={8} className="ml-2">
            <UiIcon as={X} className="text-muted-foreground" size={18}  />
          </Pressable>
        )}
      </View>
      <DateSheet
        open={open}
        value={value ?? null}
        onCommitDate={onChange}
        recurrence={recurrence}
        onCommitRecurrence={onRecurrenceChange}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
