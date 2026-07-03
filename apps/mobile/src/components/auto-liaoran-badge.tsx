import { Check } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { useAutoLiaoranCopy } from "../lib/auto-liaoran-copy";
import { cn } from "../lib/utils";
import { Icon as UiIcon } from "./ui/icon";
import LogoSvg from "../../../../logo.svg";

export function LiaoranLogoIcon({
  disabled,
  pressed,
  size,
}: {
  disabled?: boolean;
  pressed: boolean;
  size: number;
}) {
  return (
    <LogoSvg
      // Decorative — the parent Pressable owns the a11y role/label.
      // aria-hidden works on native (RN maps it) and on web (RNW renders
      // a real attribute), unlike accessible={false} which leaks the raw
      // boolean onto the DOM <svg>.
      aria-hidden
      height={size}
      opacity={disabled ? 0.28 : pressed ? 0.96 : 0.45}
      width={size}
    />
  );
}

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
  if (compact) {
    return (
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: pressed, disabled }}
        accessibilityLabel={copy.a11y}
        disabled={disabled}
        onPress={() => onPressedChange(!pressed)}
        hitSlop={8}
        className={cn(
          "relative h-8 w-8 shrink-0 items-center justify-center rounded-full border active:opacity-70",
          pressed ? "border-primary bg-primary/10" : "border-border bg-card",
          disabled ? "opacity-50" : "",
        )}
      >
        <LiaoranLogoIcon disabled={disabled} pressed={pressed} size={15} />
        {pressed && (
          <View className="absolute bottom-0 right-0 size-3 items-center justify-center rounded-full bg-primary-foreground">
            <UiIcon as={Check} className="text-primary" size={8} />
          </View>
        )}
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: pressed, disabled }}
      accessibilityLabel={copy.a11y}
      disabled={disabled}
      onPress={() => onPressedChange(!pressed)}
      hitSlop={6}
      className={cn(
        "shrink-0 flex-row items-center rounded-full border active:opacity-70",
        "min-h-10 gap-1.5 px-3 py-1.5",
        pressed ? "border-primary bg-primary/10" : "border-border bg-card",
        disabled ? "opacity-50" : "",
      )}
    >
      <LiaoranLogoIcon disabled={disabled} pressed={pressed} size={15} />
      <Text
        className={cn(
          "text-sm font-medium",
          pressed ? "text-primary" : "text-foreground",
        )}
      >
        {copy.badge}
      </Text>
    </Pressable>
  );
}
