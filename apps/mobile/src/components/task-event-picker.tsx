import {
  TASK_EVENTS,
  TASK_EVENT_LABEL_KEYS,
  type TaskEvent,
} from "@liaoran/shared";
import { Pressable, Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";

const OPTIONS = [
  { event: null, label: "task.trigger.scheduled" },
  ...TASK_EVENTS.map((event) => ({ event, label: TASK_EVENT_LABEL_KEYS[event] })),
] as const;

export function TaskEventPicker({
  value,
  onChange,
}: {
  value: TaskEvent | null;
  onChange: (event: TaskEvent | null) => void;
}) {
  const { t } = useI18n();
  return (
    <View className="gap-2 border-b border-border px-4 py-3">
      <Text className="text-xs font-medium text-muted-foreground">
        {t("task.trigger.label")}
      </Text>
      {OPTIONS.map((option) => {
        const selected = value === option.event;
        return (
          <Pressable
            key={option.event ?? "scheduled"}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            onPress={() => onChange(option.event)}
            className={cn(
              "min-h-11 justify-center rounded-md border px-3 py-2",
              selected ? "border-primary bg-primary/10" : "border-border bg-card",
            )}
          >
            <Text
              className={selected ? "text-primary text-sm" : "text-foreground text-sm"}
            >
              {t(option.label)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
