import { Sparkles } from "lucide-react-native";
import { Pressable, Text } from "react-native";
import { useAutoLiaoranCopy } from "../lib/auto-liaoran-copy";
import { cn } from "../lib/utils";
import { Icon as UiIcon } from "./ui/icon";

interface AutoLiaoranBadgeProps {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  disabled?: boolean;
}

export function AutoLiaoranBadge({
  pressed,
  onPressedChange,
  disabled,
}: AutoLiaoranBadgeProps) {
  const copy = useAutoLiaoranCopy();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: pressed, disabled }}
      accessibilityLabel={copy.a11y}
      disabled={disabled}
      onPress={() => onPressedChange(!pressed)}
      className={cn(
        "min-h-11 flex-row items-center gap-2 rounded-full border px-3.5 py-2 active:opacity-70",
        pressed
          ? "border-primary/45 bg-primary/10"
          : "border-border bg-card",
        disabled ? "opacity-50" : "",
      )}
    >
      <UiIcon
        as={Sparkles}
        className={pressed ? "text-primary" : "text-muted-foreground"}
        size={15}
      />
      <Text
        className={cn(
          "text-sm",
          pressed ? "text-primary" : "text-foreground",
        )}
      >
        {copy.badge}
      </Text>
    </Pressable>
  );
}
