import { Sparkles } from "lucide-react-native";
import { Pressable, Text } from "react-native";
import { useAutoLiaoranCopy } from "../lib/auto-liaoran-copy";
import { cn } from "../lib/utils";
import { Icon as UiIcon } from "./ui/icon";

interface AutoLiaoranBadgeProps {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  disabled?: boolean;
  size?: "default" | "compact";
}

export function AutoLiaoranBadge({
  pressed,
  onPressedChange,
  disabled,
  size = "default",
}: AutoLiaoranBadgeProps) {
  const copy = useAutoLiaoranCopy();
  const compact = size === "compact";
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: pressed, disabled }}
      accessibilityLabel={copy.a11y}
      disabled={disabled}
      onPress={() => onPressedChange(!pressed)}
      className={cn(
        "shrink-0 flex-row items-center rounded-full border active:opacity-70",
        compact
          ? "min-h-10 gap-1.5 px-3 py-1.5"
          : "min-h-11 gap-2 px-4 py-2.5",
        pressed
          ? "border-primary bg-primary"
          : "border-border bg-card",
        disabled ? "opacity-50" : "",
      )}
    >
      <UiIcon
        as={Sparkles}
        className={pressed ? "text-primary-foreground" : "text-muted-foreground"}
        size={compact ? 14 : 16}
      />
      <Text
        className={cn(
          compact ? "text-sm font-medium" : "text-base font-medium",
          pressed ? "text-primary-foreground" : "text-foreground",
        )}
      >
        {copy.badge}
      </Text>
    </Pressable>
  );
}
