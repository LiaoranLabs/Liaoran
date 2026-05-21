import type { LucideIcon } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { Icon as UiIcon } from "./ui/icon";

interface ChipProps {
  label: string;
  icon?: LucideIcon;
  /** Colored dot prefix (e.g. for priority indicator). Mutually exclusive with `icon`. */
  dotColor?: string;
  dotClassName?: string;
  /** Optional small numeric suffix rendered after the label, e.g. "Inbox · 3". */
  count?: number;
  active: boolean;
  /** Compact variant: no icon padding, smaller text. Used for the
   *  "fine-tune" row beneath presets so it sits visually quieter. */
  compact?: boolean;
  onPress: () => void;
}

/**
 * Linear-style ghost chip used across filter and capture surfaces.
 * Outlined when inactive, subtle primary tint when selected.
 */
export function Chip({
  label,
  icon: Icon,
  dotColor,
  dotClassName,
  count,
  active,
  compact = false,
  onPress,
}: ChipProps) {
  const padY = compact ? "py-1" : "py-2";
  const text = compact ? "text-xs" : "text-sm";
  return (
    <Pressable
      onPress={onPress}
      className={
        active
          ? `flex-row items-center gap-1.5 rounded-full border border-primary/60 bg-primary/15 px-3 ${padY} active:opacity-80`
          : `flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3 ${padY} active:bg-muted/20`
      }
    >
      {(dotColor || dotClassName) && (
        <View
          className={`size-2 rounded-full ${dotClassName ?? ""}`}
          style={dotClassName ? undefined : { backgroundColor: dotColor }}
        />
      )}
      {Icon && (
        <UiIcon
          as={Icon}
          className={active ? "text-primary" : "text-muted-foreground"}
          size={14}
        />
      )}
      <Text
        className={
          active
            ? `${text} font-medium text-primary`
            : `${text} text-foreground`
        }
      >
        {label}
      </Text>
      {typeof count === "number" && (
        <Text
          className={
            active
              ? `${text} text-primary/60`
              : `${text} text-muted-foreground`
          }
        >
          {count}
        </Text>
      )}
    </Pressable>
  );
}
