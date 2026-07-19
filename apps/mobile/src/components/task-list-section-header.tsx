import { AlertTriangle } from "lucide-react-native";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { cn } from "../lib/utils";
import { Icon as UiIcon } from "./ui/icon";

/**
 * The one section header for task lists (Today, Calendar, …): flat —
 * muted title on an opaque background (headers are sticky, so
 * transparent would let rows show through), no border chrome. Overdue
 * keeps its semantic tint; `trailing` carries per-surface affordances
 * such as Calendar's add-task button.
 */
export function TaskListSectionHeader({
  title,
  overdue = false,
  trailing,
}: {
  title: string;
  overdue?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <View
      className={cn(
        "min-h-11 flex-row items-center justify-between gap-2 px-4 pt-3.5 pb-2",
        overdue ? "bg-due-overdue" : "bg-card",
      )}
    >
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        {overdue && (
          <UiIcon
            as={AlertTriangle}
            className="text-due-overdue-foreground"
            size={15}
          />
        )}
        <Text
          className={cn(
            "text-base font-semibold",
            overdue ? "text-due-overdue-foreground" : "text-foreground",
          )}
          numberOfLines={1}
        >
          {title}
        </Text>
      </View>
      {trailing}
    </View>
  );
}
