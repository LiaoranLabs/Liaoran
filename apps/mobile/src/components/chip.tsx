import type { LucideIcon } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { cn } from "../lib/utils";
import type { TokenClassNames } from "../styles/themes/classes";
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
  /** Optional semantic theme token classes for the selected state. */
  activeClasses?: TokenClassNames;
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
  activeClasses,
  compact = false,
  onPress,
}: ChipProps) {
  const padY = compact ? "py-1.5" : "py-2.5";
  const padX = compact ? "px-3" : "px-3.5";
  const minHeight = compact ? "min-h-10" : "min-h-11";
  const text = compact ? "text-sm" : "text-base";
  const activeTextClassName = activeClasses?.text ?? "text-primary";
  const inactiveTextClassName = "text-muted-foreground";

  return (
    <Pressable
      onPress={onPress}
      className={cn(
        "flex-row items-center gap-1.5 rounded-full border active:opacity-80",
        minHeight,
        padX,
        padY,
        active
          ? (activeClasses
              ? `${activeClasses.bg} ${activeClasses.border}`
              : "border-primary/60 bg-primary/15")
          : "border-border bg-transparent active:bg-muted/20",
      )}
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
          className={active ? activeTextClassName : inactiveTextClassName}
          size={16}
        />
      )}
      <Text
        className={cn(
          text,
          "font-medium",
          active ? activeTextClassName : inactiveTextClassName,
        )}
      >
        {label}
      </Text>
      {typeof count === "number" && (
        <Text
          className={cn(
            text,
            "font-medium",
            active ? activeTextClassName : inactiveTextClassName,
          )}
        >
          {count}
        </Text>
      )}
    </Pressable>
  );
}
