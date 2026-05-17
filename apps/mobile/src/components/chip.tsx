import type { LucideIcon } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

interface ChipProps {
  label: string;
  icon?: LucideIcon;
  /** Colored dot prefix (e.g. for priority indicator). Mutually exclusive with `icon`. */
  dotColor?: string;
  active: boolean;
  onPress: () => void;
}

/**
 * Linear-style ghost chip used across filter and capture surfaces.
 * Outlined when inactive, subtle primary tint when selected.
 */
export function Chip({ label, icon: Icon, dotColor, active, onPress }: ChipProps) {
  return (
    <Pressable
      onPress={onPress}
      className={
        active
          ? "flex-row items-center gap-1.5 rounded-full border border-primary/60 bg-primary/15 px-3 py-2 active:opacity-80"
          : "flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3 py-2 active:bg-muted/20"
      }
    >
      {dotColor && (
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: dotColor,
          }}
        />
      )}
      {Icon && <Icon size={14} color={active ? "#5e6ad2" : "#8a8f98"} />}
      <Text
        className={
          active
            ? "text-sm font-medium text-primary"
            : "text-sm text-foreground"
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}
