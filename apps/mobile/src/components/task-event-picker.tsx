import {
  taskTriggerOptions,
  type RunNowOption,
  type TaskEvent,
} from "@liaoran/shared";
import { Pressable, Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";

export function TaskEventPicker({
  value,
  onChange,
  runNow,
}: {
  value: TaskEvent | null;
  onChange: (event: TaskEvent | null) => void;
  runNow?: RunNowOption;
}) {
  const { t } = useI18n();
  const options = taskTriggerOptions(value, runNow, t, onChange);
  return (
    <View className="gap-2 border-b border-border px-4 py-3">
      <Text className="text-xs font-medium text-muted-foreground">
        {t("task.trigger.label")}
      </Text>
      {options.map(({ key, label, selected, onSelect }) => (
        <Pressable
          key={key}
          accessibilityRole="radio"
          accessibilityState={{ checked: selected }}
          onPress={onSelect}
          className={cn(
            "min-h-11 justify-center rounded-md border px-3 py-2",
            selected ? "border-primary bg-primary/10" : "border-border bg-card",
          )}
        >
          <Text
            className={selected ? "text-primary text-sm" : "text-foreground text-sm"}
          >
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
