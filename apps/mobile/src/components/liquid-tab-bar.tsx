import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import { memo, type ReactNode, useEffect } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Theme } from "../styles/themes/colors";

// Horizontal inset of the glass pill inside each tab cell, and the
// vertical inset from the content row's top/bottom.
const PILL_INSET_X = 10;
const PILL_INSET_Y = 6;
// Height of the bar's content row (above the safe-area inset). Exported so
// overlays like the FAB can anchor themselves a fixed gap above the bar.
export const TAB_BAR_CONTENT_HEIGHT = 56;

// Apple's selection settle: a quick spring with a touch of overshoot so
// the pill flows past and snaps back rather than easing linearly.
const FLOW_SPRING = {
  damping: 16,
  stiffness: 170,
  mass: 0.9,
} as const;

// Liquid elongation: the pill stretches toward its direction of travel
// mid-flight (extra scaleX at peak distance) and relaxes back to 1 as it
// settles. Scaled around the pill centre, so the centre stays aligned.
const MAX_STRETCH = 0.42;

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

// The frosted-glass selection surface. Memoized on `theme` so a tab
// change never re-renders it — re-rendering a BlurView re-creates the
// native blur and flashes. The slide is driven by the parent's reanimated
// transform (UI thread), so this subtree stays mounted and only moves,
// frosting whichever tab icon it passes over.
const GlassPill = memo(function GlassPill({ theme }: { theme: Theme }) {
  return (
    <>
      <BlurView
        intensity={22}
        tint={theme.colorScheme === "dark" ? "light" : "dark"}
        style={StyleSheet.absoluteFill}
      />
      <View
        style={[
          StyleSheet.absoluteFill,
          styles.pillTint,
          { backgroundColor: theme.colors.primary },
        ]}
      />
      <View
        style={[styles.pillBorder, { borderColor: theme.colors.primary }]}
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

  // The bar spans the full window width, so derive each tab cell's width
  // synchronously instead of measuring via onLayout (which starts at 0
  // and would flash a zero-width pill on any re-mount).
  const tabWidth = (windowWidth - insets.left - insets.right) / routeCount;
  const pillWidth = Math.max(tabWidth - PILL_INSET_X * 2, 0);

  // `position` is the animated, fractional tab index the pill renders at;
  // `target` is where it's heading. Their gap drives the stretch.
  const position = useSharedValue(state.index);
  const target = useSharedValue(state.index);

  useEffect(() => {
    target.value = state.index;
    position.value = withSpring(state.index, FLOW_SPRING);
  }, [state.index, position, target]);

  const pillStyle = useAnimatedStyle(() => {
    const distance = Math.abs(position.value - target.value);
    const stretch = 1 + Math.min(distance, 1) * MAX_STRETCH;
    return {
      transform: [
        { translateX: position.value * tabWidth + PILL_INSET_X },
        { scaleX: stretch },
      ],
    };
  });

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: theme.colors.card,
          borderTopColor: theme.colors.border,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      <View style={styles.row}>
        <Animated.View
          pointerEvents="none"
          style={[styles.pill, { width: pillWidth }, pillStyle]}
        >
          <GlassPill theme={theme} />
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
            // Soft tactile tick on the transition — Apple pairs the pill
            // flow with a light haptic. Rejects on web / unsupported
            // hardware, so swallow.
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
              () => undefined,
            );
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
    top: PILL_INSET_Y,
    bottom: PILL_INSET_Y,
    left: 0,
    borderRadius: 22,
    overflow: "hidden",
  },
  pillTint: {
    opacity: 0.1,
  },
  pillBorder: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    opacity: 0.22,
  },
  label: {
    fontSize: 12,
    fontWeight: "600",
  },
});
