import type { Task } from "@liaoran/shared";
import { resolveChipHex } from "@liaoran/shared/util/chip-color";
import { router } from "expo-router";
import { Circle } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

interface TaskRowProps {
  task: Task;
  /** Override the default tap-to-open-detail navigation. */
  onPress?: () => void;
  /** Toggle the status circle (called when the user taps the circle, not the row body). */
  onToggleComplete?: () => void;
}

function formatDueChip(dueDate: Date | null | undefined): {
  label: string;
  overdue: boolean;
} | null {
  if (!dueDate) return null;
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  );
  const startOfDue = new Date(
    dueDate.getFullYear(),
    dueDate.getMonth(),
    dueDate.getDate(),
  );
  const dayMs = 24 * 60 * 60 * 1000;
  const diff = Math.round((startOfDue.getTime() - startOfToday.getTime()) / dayMs);
  const overdue = diff < 0;
  if (diff === 0) return { label: "Today", overdue: false };
  if (diff === 1) return { label: "Tomorrow", overdue: false };
  if (diff === -1) return { label: "Yesterday", overdue: true };
  const label = dueDate.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  return { label, overdue };
}

export function TaskRow({ task, onPress, onToggleComplete }: TaskRowProps) {
  const due = formatDueChip(task.dueDate);
  const labels = task.labels ?? [];
  const hasLabels = labels.length > 0;

  function handleRowPress() {
    if (onPress) {
      onPress();
      return;
    }
    // Detail screen lands in Phase E. Until then this is a no-op so the row
    // remains tappable (the gesture-handler swipe wrapper in C7 still works).
    // Phase E will change this to: router.push(`/tasks/${task.id}`)
    void router;
  }

  return (
    <Pressable
      onPress={handleRowPress}
      className="flex-row items-start px-4 py-3 active:bg-muted/20"
    >
      <Pressable
        onPress={onToggleComplete}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Toggle complete"
        className="pt-0.5 pr-3"
      >
        <Circle color="#8a8f98" size={20} />
      </Pressable>

      <View className="flex-1">
        <Text
          className="text-foreground text-base"
          numberOfLines={1}
        >
          {task.title}
        </Text>
        {(due || hasLabels) && (
          <View className="flex-row items-center gap-2 mt-1">
            {due && (
              <Text
                className={
                  due.overdue
                    ? "text-destructive text-xs"
                    : "text-muted-foreground text-xs"
                }
              >
                {due.label}
              </Text>
            )}
            {hasLabels && (
              <Text className="text-muted-foreground text-xs">
                · {labels.length} label
                {labels.length === 1 ? "" : "s"}
              </Text>
            )}
          </View>
        )}
      </View>
    </Pressable>
  );
}

export { resolveChipHex };
