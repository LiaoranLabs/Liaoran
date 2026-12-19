import { Animated, StyleSheet, View } from "react-native";
import type { useTaskFieldAnimation } from "../hooks/use-task-field-animation";
import { cn } from "../lib/utils";

export function TaskFieldHighlight({
  animation,
  haloClassName,
}: {
  animation: ReturnType<typeof useTaskFieldAnimation>;
  haloClassName?: string;
}) {
  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      style={[StyleSheet.absoluteFill, animation.highlightStyle]}
    >
      <View
        className={cn(
          "absolute -inset-x-1 -inset-y-1 rounded-md",
          haloClassName
            ? cn("border-2", haloClassName)
            : "border border-primary/40 bg-primary/15",
        )}
      />
    </Animated.View>
  );
}
