import { Calendar, X } from "lucide-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { TaskRecurrence } from "@liaoran/shared";
import { DateSheet } from "./date-sheet";
import { formatDatePickerRowValue } from "@liaoran/shared/util/date-display";
import { useI18n } from "../lib/i18n";
import { Icon as UiIcon } from "./ui/icon";

export type { RecurrenceRule } from "./date-sheet";

interface DatePickerRowProps {
  label: string;
  value: Date | null | undefined;
  onChange: (next: Date | null) => void;
  recurrence?: TaskRecurrence | null;
  onRecurrenceChange?: (next: TaskRecurrence | null) => void;
}

export function DatePickerRow({
  label,
  value,
  onChange,
  recurrence,
  onRecurrenceChange,
}: DatePickerRowProps) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const valueLabel = value ? formatDatePickerRowValue(value, locale) : "—";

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
            {valueLabel}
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
