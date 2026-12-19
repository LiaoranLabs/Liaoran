import type { LucideIcon } from "lucide-react-native";
import { View } from "react-native";
import { Icon } from "./ui/icon";
import { Text } from "./ui/text";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  hint?: string;
}

export const EMPTY_STATE_LIST_CONTAINER_CLASS = "px-4 pt-6";

export function EmptyState({
  icon,
  title,
  description,
  hint,
}: EmptyStateProps) {
  return (
    <View className="min-h-80 items-center justify-center rounded-[20px] border border-hairline bg-card px-5 py-9">
      <View className="size-16 items-center justify-center rounded-full bg-warning">
        <Icon as={icon} size={30} className="text-accent-foreground" />
      </View>
      <Text variant="large" className="mt-5 text-center text-xl font-semibold">
        {title}
      </Text>
      {description && (
        <Text variant="muted" className="mt-3 text-center leading-6">
          {description}
        </Text>
      )}
      {hint && (
        <Text variant="muted" className="text-xs text-center mt-3">
          {hint}
        </Text>
      )}
    </View>
  );
}
