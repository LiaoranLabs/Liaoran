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

/**
 * Mirror of apps/web's inbox-empty-state DESIGN.md pattern:
 *   rounded-xl border-dashed border-border bg-card/30
 *   + centered icon in a bg-primary/10 circle
 *   + semibold title + muted description + muted hint
 *
 * Reused by Inbox, Today, and Calendar empty surfaces.
 */
export function EmptyState({ icon, title, description, hint }: EmptyStateProps) {
  return (
    <View className="rounded-xl border border-dashed border-border bg-card/30 px-6 py-10 items-center">
      <View className="w-11 h-11 rounded-full bg-primary/10 items-center justify-center">
        <Icon as={icon} size={20} className="text-primary" />
      </View>
      <Text variant="large" className="mt-4 text-center">
        {title}
      </Text>
      {description && (
        <Text variant="muted" className="text-center mt-2 leading-6">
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
