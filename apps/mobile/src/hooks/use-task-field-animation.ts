import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { USE_NATIVE_DRIVER } from "../lib/animation";

const DURATION_MS = 600;

export function useTaskFieldAnimation(value: string | number | undefined) {
  const [progress] = useState(() => new Animated.Value(1));
  const previous = useRef(value);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const changed = previous.current !== value;
    previous.current = value;
    if (!changed) {
      progress.setValue(1);
      return;
    }

    progress.setValue(0);
    if (reducedMotion) {
      const timer = setTimeout(() => progress.setValue(1), DURATION_MS);
      return () => clearTimeout(timer);
    }
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: DURATION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: USE_NATIVE_DRIVER,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, reducedMotion, value]);

  return useMemo(
    () => ({
      motionStyle: {
        transform: reducedMotion
          ? []
          : [
              {
                scale: progress.interpolate({
                  inputRange: [0, 0.4, 1],
                  outputRange: [1, 1.04, 1],
                }),
              },
            ],
      },
      highlightStyle: {
        opacity: progress.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 0],
        }),
      },
    }),
    [progress, reducedMotion],
  );
}
