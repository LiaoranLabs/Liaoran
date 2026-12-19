import { BlurView } from "expo-blur";
import { ImpactFeedbackStyle, playImpact } from "../lib/haptics";
import type { BottomTabBarProps } from "expo-router/tabs";
import { memo, useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Theme } from "../styles/themes/colors";

export const TAB_BAR_CONTENT_HEIGHT = 56;

const WEB_APP_BOTTOM_INSET = 20;
const isStandaloneWebApp =
  Platform.OS === "web" &&
  typeof window !== "undefined" &&
  (window.matchMedia?.("(display-mode: standalone)").matches === true ||
    (window.navigator as { standalone?: boolean }).standalone === true);

export function tabBarBottomInset(safeAreaBottom: number): number {
  return Math.max(
    safeAreaBottom,
    isStandaloneWebApp ? WEB_APP_BOTTOM_INSET : 0,
  );
}

const SOLID_OPACITY = 0.16;

const MAX_STRETCH_X = 0.25;
const MAX_STRETCH_Y = 0.16;

const FLOW_SPRING = {
  damping: 16,
  stiffness: 170,
  mass: 0.9,
} as const;

type LiquidTabBarProps = BottomTabBarProps & {
  theme: Theme;
};

const GlassLayer = memo(function GlassLayer({ theme }: { theme: Theme }) {
  return (
    <>
      <BlurView
        intensity={26}
        tint={theme.colorScheme === "dark" ? "light" : "default"}
        style={StyleSheet.absoluteFill}
      />
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: theme.colors.primary, opacity: 0.1 },
        ]}
      />
    </>
  );
});

export function LiquidTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  theme,
}: LiquidTabBarProps) {
  const insets = useSafeAreaInsets();
  const [rowWidth, setRowWidth] = useState(0);
  const routeCount = state.routes.length;

  const tabWidth = rowWidth / routeCount;

  const position = useSharedValue(state.index);
  const target = useSharedValue(state.index);

  useEffect(() => {
    target.value = state.index;
    position.value = withSpring(state.index, FLOW_SPRING);
  }, [state.index, position, target]);

  const motion = useDerivedValue(() =>
    Math.min(Math.abs(position.value - target.value), 1),
  );

  const pillStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: position.value * tabWidth },
      { scaleX: 1 + motion.value * MAX_STRETCH_X },
      { scaleY: 1 + motion.value * MAX_STRETCH_Y },
    ],
  }));

  const glassStyle = useAnimatedStyle(() => ({ opacity: motion.value }));
  const solidStyle = useAnimatedStyle(() => ({
    opacity: (1 - motion.value) * SOLID_OPACITY,
  }));

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: theme.colors.card,
          borderTopColor: theme.colors.border,
          paddingBottom: tabBarBottomInset(insets.bottom),
        },
      ]}
    >
      <View
        style={styles.row}
        onLayout={({ nativeEvent }) => setRowWidth(nativeEvent.layout.width)}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.pill,
            { width: Math.max(0, tabWidth - 10) },
            pillStyle,
          ]}
        >
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: theme.colors.primary },
              solidStyle,
            ]}
          />
          <Animated.View style={[StyleSheet.absoluteFill, glassStyle]}>
            <GlassLayer theme={theme} />
          </Animated.View>
        </Animated.View>

        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const focused = state.index === index;
          const color = focused
            ? theme.colors.primary
            : theme.colors.mutedForeground;
          const label =
            typeof options.title === "string" ? options.title : route.name;

          const onPress = () => {
            const event = emitter.emit({
              type: "tabPress",
              target: route.key,
              canPreventDefault: true,
            });
            if (focused || event.defaultPrevented) return;
            playImpact(ImpactFeedbackStyle.Light);
            navigateToTab(route.key);
          };

          const onLongPress = () => {
            emitter.emit({ type: "tabLongPress", target: route.key });
          };

          return (
            <Pressable
              key={route.key}
              accessibilityRole="button"
              accessibilityState={focused ? { selected: true } : {}}
              accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
              onPress={onPress}
              onLongPress={onLongPress}
              style={styles.tab}
            >
              {options.tabBarIcon?.({ focused, color, size: 24 })}
              <Text numberOfLines={1} style={[styles.label, { color }]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flexDirection: "row",
    height: TAB_BAR_CONTENT_HEIGHT,
    alignItems: "stretch",
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  pill: {
    position: "absolute",
    top: 4,
    bottom: 4,
    left: 5,
    borderRadius: 15,
    overflow: "hidden",
  },
  label: {
    fontSize: 12,
    fontWeight: "600",
  },
});
