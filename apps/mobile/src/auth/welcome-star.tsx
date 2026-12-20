import { useEffect } from "react";
import { StyleSheet } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import Svg, {
  Circle,
  Defs,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Stop,
} from "react-native-svg";
import Logo from "../../../../logo.svg";
import { useLaunchColors } from "../components/launch-screen";

const AnimatedPath = Animated.createAnimatedComponent(Path);
const glint = "M0-11Q1-1 9 0Q1 1 0 11Q-1 1-9 0Q-1-1 0-11Z";
const blueSection =
  "M 269.7196 175.2744 L 366.3044 226.052 A 13.8371 13.8371 0 0 0 379.1823 226.052 L 475.7671 175.2744 L 457.321 282.8231 A 13.8371 13.8371 0 0 0 461.3006 295.0708 L 539.4393 371.2372 L 431.4542 386.9284 A 13.8371 13.8371 0 0 0 421.0357 394.4978 L 372.7434 492.3489 L 487.9274 475.6117 L 745.4867 438.1861 L 559.115 256.5186 L 603.1114 0 L 372.7434 121.1117 Z";
const logoWidth = 152;
const radius = logoWidth / (2 * Math.cos(Math.PI / 10));
const points = Array.from({ length: 10 }, (_, i) => {
  const angle = ((i * 36 - 54) * Math.PI) / 180;
  const r = i % 2 === 0 ? radius : radius / 2;
  return [180 + r * Math.cos(angle), 147 + r * Math.sin(angle)];
});
const outline = `M${points.join("L")}Z`;
const perimeter =
  points.length *
  Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]);
const lap = 1800;
const duration = lap + 1280;

export function WelcomeStar({
  open,
  progress,
}: {
  open: boolean;
  progress: SharedValue<number>;
}) {
  const { dark } = useLaunchColors();
  const reducedMotion = useReducedMotion();
  const elapsed = useSharedValue(reducedMotion ? duration : 0);
  useEffect(() => {
    if (reducedMotion) {
      elapsed.value = duration;
      return;
    }
    if (open) return;
    elapsed.value = 0;
    elapsed.value = withDelay(
      200,
      withTiming(duration, { duration, easing: Easing.linear }),
    );
    return () => cancelAnimation(elapsed);
  }, [elapsed, open, reducedMotion]);

  const fraction = useDerivedValue(() => Math.min(elapsed.value / lap, 1));
  const line = useAnimatedProps(() => ({
    strokeDashoffset: perimeter * (1 - fraction.value),
  }));
  const shrink = useDerivedValue(() =>
    interpolate(progress.value, [0, 0.72], [0, 1], "clamp"),
  );
  const trace = useDerivedValue(
    () =>
      (1 - shrink.value) *
      interpolate(elapsed.value, [lap, lap + 330], [1, 0], "clamp"),
  );
  const trail = useAnimatedStyle(() => ({ opacity: trace.value }));
  const emblem = useAnimatedStyle(() => ({ opacity: 1 - trace.value }));
  const highlight = useAnimatedStyle(() => ({
    opacity:
      (1 - shrink.value) *
      interpolate(
        elapsed.value,
        [lap, lap + 480, lap + 920, duration],
        [0, 1, 0.5, dark ? 0.92 : 0.66],
        "clamp",
      ),
  }));
  const star = useAnimatedStyle(() => {
    const edge = fraction.value * points.length;
    const i = Math.min(Math.floor(edge), points.length - 1);
    const [x, y] = points[i];
    const [nextX, nextY] = points[(i + 1) % points.length];
    return {
      opacity: 1 - shrink.value,
      transform: [
        { translateX: x + (nextX - x) * (edge - i) },
        { translateY: y + (nextY - y) * (edge - i) },
        { rotate: `${fraction.value * 360}deg` },
        {
          scale: interpolate(
            elapsed.value,
            [lap, lap + 300, lap + 820, duration],
            [1, 1.25, 0.5, 0.6],
            "clamp",
          ),
        },
      ],
    };
  });
  const flight = useAnimatedStyle(() => {
    const p = shrink.value;
    return {
      transform: [
        { translateX: 99 * p },
        { translateY: -98 * p - 19 * Math.sin(Math.PI * p) },
        { scale: 1 - 0.82 * p },
      ],
    };
  });

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, flight]}
      pointerEvents="none"
    >
      <Animated.View style={[styles.emblem, emblem]}>
        <Logo width="100%" height="100%" />
        <Animated.View style={[StyleSheet.absoluteFill, highlight]}>
          <Svg width="100%" height="100%" viewBox="0 0 745.4867 709">
            <Defs>
              <LinearGradient id="blueLight" x1="0%" y1="0%" x2="30%" y2="100%">
                <Stop stopColor="#a0e1ff" />
                <Stop offset={0.55} stopColor="#44b2ff" />
                <Stop offset={1} stopColor="#1474d2" />
              </LinearGradient>
            </Defs>
            <Path d={blueSection} fill="url(#blueLight)" />
          </Svg>
        </Animated.View>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, trail]}>
        <Svg width={360} height={296} viewBox="0 0 360 296">
          <G fill="none" strokeLinejoin="round" strokeLinecap="round">
            <Path
              d={outline}
              stroke={dark ? "#bce0ff" : "#719dc8"}
              strokeWidth={1.6}
              strokeDasharray="2 5"
              opacity={0.7}
            />
            <AnimatedPath
              d={outline}
              stroke={dark ? "#fff2aa" : "#eca218"}
              strokeWidth={3.4}
              strokeDasharray={[perimeter, perimeter]}
              animatedProps={line}
            />
          </G>
          {points.map(([x, y], i) => (
            <G
              key={i}
              translateX={x}
              translateY={y}
              scale={i % 2 === 0 ? 1 : 0.48}
            >
              <Circle r={11} fill="#ffe598" opacity={0.15} />
              <Path d={glint} fill={i % 2 === 0 ? "#ffb800" : "#68aff0"} />
              <Circle r={2.7} fill="#fff" />
            </G>
          ))}
        </Svg>
      </Animated.View>
      <Animated.View style={[styles.star, star]}>
        <Svg width={64} height={64} viewBox="-32 -32 64 64">
          <Defs>
            <RadialGradient id="glow">
              <Stop stopColor="#fff4c2" />
              <Stop offset={0.3} stopColor="#ffce51" stopOpacity={0.75} />
              <Stop offset={1} stopColor="#ffc751" stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle r={31} fill="url(#glow)" />
          <Path d={glint} fill="#fffbed" scale={1.35} />
        </Svg>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  emblem: {
    position: "absolute",
    width: logoWidth,
    height: (logoWidth * 709) / 745.4867,
    left: 180 - logoWidth / 2,
    top: 147 - radius * Math.cos(Math.PI / 5),
  },
  star: { position: "absolute", left: -32, top: -32, width: 64, height: 64 },
});
