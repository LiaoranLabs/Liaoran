import type { LucideIcon } from "lucide-react-native";
import { Text, View } from "react-native";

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
export function EmptyState({ icon: Icon, title, description, hint }: EmptyStateProps) {
  return (
    <View className="rounded-xl border border-dashed border-border bg-card/30 px-6 py-10 items-center">
      <View className="w-11 h-11 rounded-full bg-primary/10 items-center justify-center">
        <Icon color="#5e6ad2" size={20} />
      </View>
      <Text className="text-foreground text-base font-semibold mt-4 text-center">
        {title}
      </Text>
      {description && (
        <Text className="text-muted-foreground text-sm text-center mt-2 leading-6">
          {description}
        </Text>
      )}
      {hint && (
        <Text className="text-muted-foreground text-xs text-center mt-3">
          {hint}
        </Text>
      )}
    </View>
  );
}
