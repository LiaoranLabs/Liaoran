import type { Task } from "@liaoran/shared";
import { resolveChipHex } from "@liaoran/shared/util/chip-color";
import { router } from "expo-router";
import { Check, Circle, Trash2 } from "lucide-react-native";
import { useRef } from "react";
import { Pressable, Text, View } from "react-native";
import { RectButton, Swipeable } from "react-native-gesture-handler";

interface TaskRowProps {
  task: Task;
  onPress?: () => void;
  onToggleComplete?: () => void;
  /** Swipe-left (right-action) handler — typically delete. */
  onSwipeDelete?: () => void;
  /** Swipe-right (left-action) handler — typically mark done. */
  onSwipeComplete?: () => void;
}

function formatDueChip(
  dueDate: Date | null | undefined,
): { label: string; overdue: boolean } | null {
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
  const diff = Math.round(
    (startOfDue.getTime() - startOfToday.getTime()) / dayMs,
  );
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

function LeftAction() {
  return (
    <RectButton
      style={{
        backgroundColor: "#10b981",
        justifyContent: "center",
        alignItems: "flex-start",
        paddingLeft: 24,
        flex: 1,
      }}
    >
      <Check color="#ffffff" size={22} />
    </RectButton>
  );
}

function RightAction() {
  return (
    <RectButton
      style={{
        backgroundColor: "#ef4444",
        justifyContent: "center",
        alignItems: "flex-end",
        paddingRight: 24,
        flex: 1,
      }}
    >
      <Trash2 color="#ffffff" size={22} />
    </RectButton>
  );
}

export function TaskRow({
  task,
  onPress,
  onToggleComplete,
  onSwipeDelete,
  onSwipeComplete,
}: TaskRowProps) {
  const swipeRef = useRef<Swipeable | null>(null);
  const due = formatDueChip(task.dueDate);
  const labels = task.labels ?? [];
  const hasLabels = labels.length > 0;

  function handleRowPress() {
    if (onPress) {
      onPress();
      return;
    }
    // Detail screen lands in Phase E. Until then this is a no-op so
    // the row remains tappable (Swipeable still works around it).
    // Phase E will change this to: router.push(`/tasks/${task.id}`)
    void router;
  }

  return (
    <Swipeable
      ref={swipeRef}
      friction={2}
      leftThreshold={80}
      rightThreshold={80}
      renderLeftActions={onSwipeComplete ? () => <LeftAction /> : undefined}
      renderRightActions={onSwipeDelete ? () => <RightAction /> : undefined}
      onSwipeableOpen={(direction) => {
        // Close immediately so the row snaps back, then commit the mutation.
        swipeRef.current?.close();
        if (direction === "left" && onSwipeComplete) onSwipeComplete();
        if (direction === "right" && onSwipeDelete) onSwipeDelete();
      }}
    >
      <Pressable
        onPress={handleRowPress}
        className="flex-row items-start px-4 py-3 bg-background active:bg-muted/20"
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
          <Text className="text-foreground text-base" numberOfLines={1}>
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
    </Swipeable>
  );
}

export { resolveChipHex };
