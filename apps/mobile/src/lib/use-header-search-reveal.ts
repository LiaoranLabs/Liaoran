import { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

const TOP_EPSILON = 2;
const GESTURE_THRESHOLD = 4;
const REVEAL_DISTANCE = 64;
const OPEN_THRESHOLD = 0.5;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function useHeaderSearchReveal({
  searchActive,
}: {
  searchActive: boolean;
}) {
  const [open, setOpenState] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;
  const scrollY = useRef(0);
  const gestureStartProgress = useRef(0);
  const latestProgress = useRef(0);

  useEffect(() => {
    const id = progress.addListener(({ value }) => {
      latestProgress.current = value;
    });
    return () => progress.removeListener(id);
  }, [progress]);

  function animateTo(value: number) {
    Animated.timing(progress, {
      toValue: value,
      duration: 150,
      useNativeDriver: false,
    }).start();
  }

  useEffect(() => {
    animateTo(searchActive || open ? 1 : 0);
  }, [searchActive, open]);

  function settle(nextOpen: boolean) {
    setOpenState(nextOpen);
    animateTo(nextOpen || searchActive ? 1 : 0);
  }

  const refreshEnabled = open || searchActive;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, gesture) => {
          const vertical = Math.abs(gesture.dy) > Math.abs(gesture.dx);
          if (!vertical || Math.abs(gesture.dy) < GESTURE_THRESHOLD) {
            return false;
          }
          if (scrollY.current > TOP_EPSILON) return false;
          if (gesture.dy > 0 && latestProgress.current < 1) return true;
          if (
            gesture.dy < 0 &&
            !searchActive &&
            latestProgress.current > 0
          ) {
            return true;
          }
          return false;
        },
        onPanResponderGrant: () => {
          progress.stopAnimation((value) => {
            latestProgress.current = value;
            gestureStartProgress.current = value;
          });
        },
        onPanResponderMove: (_, gesture) => {
          if (searchActive) {
            progress.setValue(1);
            return;
          }
          const next = clamp01(
            gestureStartProgress.current + gesture.dy / REVEAL_DISTANCE,
          );
          latestProgress.current = next;
          progress.setValue(next);
        },
        onPanResponderRelease: () => {
          if (searchActive) {
            settle(true);
            return;
          }
          settle(latestProgress.current >= OPEN_THRESHOLD);
        },
        onPanResponderTerminate: () => {
          animateTo(searchActive || open ? 1 : 0);
        },
      }),
    [open, progress, searchActive],
  );

  const listProps = useMemo(
    () =>
      ({
        bounces: refreshEnabled,
        overScrollMode: refreshEnabled ? "auto" : "never",
        scrollEventThrottle: 16,
        onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
          scrollY.current = Math.max(0, event.nativeEvent.contentOffset.y);
        },
      }) satisfies {
        bounces: boolean;
        overScrollMode: "auto" | "never";
        scrollEventThrottle: number;
        onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
      },
    [refreshEnabled],
  );

  return {
    listProps,
    panHandlers: panResponder.panHandlers,
    progress,
    refreshEnabled,
    setOpen: settle,
  };
}
