import { BlurView } from "expo-blur";
import { ImpactFeedbackStyle, playImpact } from "../lib/haptics";
import { memo, type ReactNode, useEffect } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Theme } from "../styles/themes/colors";

// Exported height lets overlays (the FAB) anchor a fixed gap above the
// bar. The indicator fills each tab cell edge to edge, so there is no
// inset to thread through.
export const TAB_BAR_CONTENT_HEIGHT = 56;

// Installed web apps (display-mode standalone) render edge-to-edge but
// report ZERO safe-area insets (no viewport-fit=cover), so the bar sits
// on the iPhone home-indicator gesture area. Give it a floor there; the
// in-browser page keeps Safari's own chrome as its spacing.
const WEB_APP_BOTTOM_INSET = 20;
const isStandaloneWebApp =
  Platform.OS === "web" &&
  typeof window !== "undefined" &&
  (window.matchMedia?.("(display-mode: standalone)").matches === true ||
    (window.navigator as { standalone?: boolean }).standalone === true);

/** Bottom inset for the tab bar: the safe-area inset, with a standalone
 * web-app floor. The FAB anchors with the same value so its gap holds. */
export function tabBarBottomInset(safeAreaBottom: number): number {
  return Math.max(safeAreaBottom, isStandaloneWebApp ? WEB_APP_BOTTOM_INSET : 0);
}

// Opacity of the settled solid colour block (the resting state, covering
// the full cell).
const SOLID_OPACITY = 0.16;
// The indicator swells in BOTH axes at peak travel — a liquid droplet
// bulging as it flows — then relaxes to 1 (full cell, no swell) once
// settled. Slightly more horizontal so it elongates toward its travel.
const MAX_STRETCH_X = 0.25;
const MAX_STRETCH_Y = 0.16;

// Quick spring with a touch of overshoot so the indicator flows between
// tabs rather than easing linearly.
const FLOW_SPRING = {
  damping: 16,
  stiffness: 170,
  mass: 0.9,
} as const;

// Minimal structural typing of the bottom-tab bar props we use. Typed
// locally because @react-navigation/bottom-tabs is only a transitive dep
// under pnpm and isn't reliably importable by name; React Navigation's
// real props are structurally assignable to this.
type TabRoute = { key: string; name: string; params?: object };

type TabDescriptor = {
  options: {
    title?: string;
    tabBarAccessibilityLabel?: string;
    tabBarIcon?: (props: {
      focused: boolean;
      color: string;
      size: number;
    }) => ReactNode;
  };
};

type TabPressEvent = {
  type: "tabPress" | "tabLongPress";
  target: string;
  canPreventDefault?: boolean;
};

type LiquidTabBarProps = {
  state: { index: number; routes: TabRoute[] };
  descriptors: Record<string, TabDescriptor>;
  navigation: {
    emit: (event: TabPressEvent) => {
      readonly type: TabPressEvent["type"];
      defaultPrevented?: boolean;
    };
    navigate: (name: string, params?: object) => void;
  };
  theme: Theme;
};

// The frosted glass shown only while the indicator is in motion. Memoized
// so a tab change never re-creates the native blur (which flashes); its
// visibility is driven by the parent's animated opacity.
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
  navigation,
  theme,
}: LiquidTabBarProps) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const routeCount = state.routes.length;

  // Full-width bar, so derive each cell's width synchronously (no onLayout
  // 0-width frame on a re-mount).
  const tabWidth = (windowWidth - insets.left - insets.right) / routeCount;

  // `position` is the animated fractional tab index the indicator sits at;
  // `target` is where it's heading.
  const position = useSharedValue(state.index);
  const target = useSharedValue(state.index);

  useEffect(() => {
    target.value = state.index;
    position.value = withSpring(state.index, FLOW_SPRING);
  }, [state.index, position, target]);

  // The single "in motion" signal: ~1 while flowing, 0 once settled. Drives
  // the liquid swell and the glass↔solid crossfade below.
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

  // Glass fades in while moving; the solid block is its inverse — the
  // resting state.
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
      <View style={styles.row}>
        <Animated.View
          pointerEvents="none"
          style={[styles.pill, { width: tabWidth }, pillStyle]}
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
            const event = navigation.emit({
              type: "tabPress",
              target: route.key,
              canPreventDefault: true,
            });
            if (focused || event.defaultPrevented) return;
            // Soft tactile tick on the transition.
            playImpact(ImpactFeedbackStyle.Light);
            navigation.navigate(route.name, route.params);
          };

          const onLongPress = () => {
            navigation.emit({ type: "tabLongPress", target: route.key });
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
    top: 0,
    bottom: 0,
    left: 0,
  },
  label: {
    fontSize: 12,
    fontWeight: "600",
  },
});
