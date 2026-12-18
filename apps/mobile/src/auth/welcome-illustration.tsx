import { demoTasks } from "@liaoran/shared/locales/landing";
import { ChartLine, Check, MapPinned, NotebookPen } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  type SharedValue,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
  ZoomIn,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { useI18n } from "../lib/i18n";
import { WelcomeStar } from "./welcome-star";

const notes = [
  {
    ...demoTasks.markets,
    topic: "mobile.welcome.markets",
    Icon: ChartLine,
    paper: "#ffe59a",
    ink: "#a45c03",
    x: 75,
    y: 46,
    angle: -10,
    arc: 16,
  },
  {
    ...demoTasks.meeting,
    topic: "mobile.welcome.meeting",
    Icon: NotebookPen,
    paper: "#c3dcff",
    ink: "#095cb2",
    x: 284,
    y: 229,
    angle: 11,
    arc: -6,
  },
  {
    ...demoTasks.weekend,
    topic: "mobile.welcome.weekend",
    Icon: MapPinned,
    paper: "#bfead5",
    ink: "#0e755d",
    x: 78,
    y: 247,
    angle: 6,
    arc: 16,
  },
] as const;

const rowHeight = 56;
const rowTop = (index: number) => 80 + rowHeight * index;

function Note({
  index,
  checked,
  progress,
}: {
  index: number;
  checked: boolean;
  progress: SharedValue<number>;
}) {
  const { t, locale } = useI18n();
  const { x, y, angle, arc, Icon, ink, paper, topic, label, time } =
    notes[index];
  const fontSize = locale === "en" ? 13 : 17;
  const top = rowTop(index);
  const arrival = useDerivedValue(() =>
    interpolate(
      progress.value,
      [index * 0.07, 0.86 + index * 0.07],
      [0, 1],
      "clamp",
    ),
  );
  const flight = useAnimatedStyle(() => {
    const p = arrival.value;
    return {
      transform: [
        { translateX: (x - 180) * (1 - p) },
        {
          translateY:
            (y - top - rowHeight / 2) * (1 - p) + arc * Math.sin(Math.PI * p),
        },
        { rotate: `${angle * (1 - p)}deg` },
      ],
    };
  });
  const sheet = useAnimatedStyle(() => ({
    opacity: interpolate(arrival.value, [0.5, 0.85], [1, 0], "clamp"),
    transform: [
      { scaleX: 1 + 0.55 * arrival.value },
      { scaleY: 1 - 0.22 * arrival.value },
    ],
  }));
  const content = useAnimatedStyle(() => ({
    transform: [{ translateX: -26 * arrival.value }],
  }));
  const caption = useAnimatedStyle(() => ({
    opacity: interpolate(arrival.value, [0.24, 0.5], [1, 0], "clamp"),
  }));
  const task = useAnimatedStyle(() => ({
    opacity: interpolate(arrival.value, [0.5, 0.85], [0, 1], "clamp"),
  }));
  const stamp = useAnimatedStyle(() => ({
    transform: [
      { translateX: 94 * (1 - (1 - arrival.value) ** 2) },
      { translateY: 11 * (1 - arrival.value ** 3) },
    ],
  }));
  const check = useAnimatedStyle(() => ({
    opacity: interpolate(arrival.value, [0.72, 1], [0, 1], "clamp"),
    transform: [{ scale: arrival.value }],
  }));

  return (
    <Animated.View style={[styles.row, { top }, flight]}>
      <Animated.View style={[styles.paper, sheet]}>
        <Svg width={134} height={64}>
          <Path
            d="M12 0H117L134 17V52Q134 64 122 64H12Q0 64 0 52V12Q0 0 12 0"
            fill={paper}
          />
          <Path d="M117 0V12Q117 17 122 17H134Z" fill="#fff" opacity={0.68} />
        </Svg>
        <View style={styles.tape} />
      </Animated.View>
      <Animated.View style={[styles.content, content]}>
        <View style={[styles.symbol, { backgroundColor: paper }]}>
          <Icon size={19} color={ink} strokeWidth={2} />
        </View>
        <Animated.Text
          allowFontScaling={false}
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.label, styles.topic, { fontSize }, caption]}
        >
          {t(topic)}
        </Animated.Text>
        <Animated.Text
          allowFontScaling={false}
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.label, { fontSize }, task, checked && styles.done]}
        >
          {t(label)}
        </Animated.Text>
      </Animated.View>
      <Animated.Text allowFontScaling={false} style={[styles.time, stamp]}>
        {time}
      </Animated.Text>
      <Animated.View style={[styles.check, checked && styles.checked, check]}>
        {checked && (
          <Animated.View entering={ZoomIn.duration(160)}>
            <Check size={17} color="#fff" strokeWidth={3} />
          </Animated.View>
        )}
      </Animated.View>
    </Animated.View>
  );
}

export function WelcomeIllustration({ width }: { width: number }) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(0);
  const [completed, setCompleted] = useState<number[] | null>(null);
  const open = completed !== null;
  const scale = width / 360;
  const notebook = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.18, 0.58], [0, 1], "clamp"),
    transform: [{ scale: 0.72 + 0.28 * progress.value }],
  }));
  const header = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.6, 0.92], [0, 1], "clamp"),
  }));

  function toggleList() {
    const target = open ? 0 : 1;
    setCompleted(open ? null : []);
    progress.value = reducedMotion
      ? target
      : withTiming(target, {
          duration: 760,
          easing: Easing.inOut(Easing.quad),
        });
  }

  function toggleNote(index: number) {
    setCompleted((items) => {
      if (!items) return null;
      return items.includes(index)
        ? items.filter((i) => i !== index)
        : [...items, index];
    });
  }

  return (
    <View
      style={{
        width,
        height: 296 * scale,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View style={[styles.stage, { transform: [{ scale }] }]}>
        <View style={StyleSheet.absoluteFill} pointerEvents="none" aria-hidden>
          <Animated.View style={[styles.notebook, notebook]}>
            <View style={styles.cover} />
            <View style={styles.page}>
              <Animated.View style={[styles.header, header]}>
                <Text allowFontScaling={false} style={styles.today}>
                  {t("common.today")}
                </Text>
                <Text allowFontScaling={false} style={styles.count}>
                  {completed?.length ?? 0} / {notes.length}
                </Text>
              </Animated.View>
              <View style={styles.rule} />
              <View style={styles.rule} />
            </View>
          </Animated.View>
          <WelcomeStar progress={progress} open={open} />
          {notes.map(({ label }, index) => (
            <Note
              key={label}
              index={index}
              checked={!!completed?.includes(index)}
              progress={progress}
            />
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(
            open ? "mobile.welcome.replay" : "mobile.welcome.organize",
          )}
          onPress={toggleList}
          style={open ? styles.replay : StyleSheet.absoluteFill}
        />
        {open &&
          notes.map(({ label, time }, index) => (
            <Pressable
              key={label}
              accessibilityRole="checkbox"
              accessibilityLabel={`${t(label)}, ${time}`}
              accessibilityState={{ checked: completed.includes(index) }}
              onPress={() => toggleNote(index)}
              style={[styles.row, { top: rowTop(index) }]}
            />
          ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { width: 360, height: 296, flexShrink: 0 },
  notebook: {
    position: "absolute",
    left: 39,
    top: 22,
    width: 282,
    height: 248,
  },
  cover: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#4987d9",
    borderRadius: 23,
    transform: [{ rotate: "2.5deg" }],
    boxShadow: "0 8px 18px #10285030",
  },
  page: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#fffefa",
    borderRadius: 22,
    paddingHorizontal: 20,
  },
  header: {
    height: 58,
    paddingRight: 58,
    paddingLeft: 5,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1.5,
    borderColor: "#dce4ef",
  },
  today: { fontSize: 22, fontWeight: "700", color: "#122e53" },
  count: {
    fontSize: 15,
    fontWeight: "600",
    color: "#536989",
    fontVariant: ["tabular-nums"],
  },
  rule: { height: rowHeight, borderBottomWidth: 1.5, borderColor: "#dce4ef" },
  replay: { position: "absolute", top: 22, left: 39, width: 282, height: 58 },
  row: {
    position: "absolute",
    left: 40,
    width: 280,
    height: rowHeight,
    justifyContent: "center",
    alignItems: "center",
  },
  paper: {
    position: "absolute",
    width: 134,
    height: 64,
    borderRadius: 12,
    borderTopRightRadius: 25,
    boxShadow: "0 6px 12px #0b244d30",
  },
  tape: {
    position: "absolute",
    alignSelf: "center",
    width: 44,
    height: 13,
    top: -6,
    backgroundColor: "#f9f1dbcc",
    transform: [{ rotate: "-3deg" }],
  },
  content: {
    position: "absolute",
    left: 80,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  symbol: {
    width: 33,
    height: 33,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#ffffffbb",
  },
  label: { fontWeight: "600", color: "#132c4c", maxWidth: 114 },
  topic: {
    position: "absolute",
    left: 39,
    maxWidth: 84,
    transform: [{ translateY: -10 }],
  },
  time: {
    position: "absolute",
    left: 119,
    color: "#415771",
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },
  done: { color: "#60738f", textDecorationLine: "line-through" },
  check: {
    position: "absolute",
    left: 24,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.6,
    borderColor: "#99b0ce",
  },
  checked: { backgroundColor: "#1267ca", borderColor: "#1267ca" },
});
