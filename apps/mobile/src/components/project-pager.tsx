import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { View, useWindowDimensions } from "react-native";
import PagerView, {
  type PagerViewOnPageScrollEvent,
  type PagerViewOnPageSelectedEvent,
} from "react-native-pager-view";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import type { ProjectFilterValue } from "../lib/task-filters";

// Each title's column width is screenW / 2. The geometry then puts a
// neighbor column's center exactly on the viewport edge when the
// focused column is centered — so whatever text is centered inside
// that column shows up half-visible on the peek side, regardless of
// how long the title is. Long titles ellipsize to fit the column.
function columnWidth(screenW: number): number {
  return Math.floor(screenW / 2);
}

interface ProjectPagerProps {
  projects: { id: string; name: string }[] | undefined;
  currentProject: ProjectFilterValue;
  onSelectProject: (value: ProjectFilterValue) => void;
  renderPage: (projectValue: ProjectFilterValue) => ReactNode;
}

function projectLabel(
  value: ProjectFilterValue,
  projects: { id: string; name: string }[],
): string {
  if (value === undefined) return "All Tasks";
  if (value === null) return "No Project";
  return projects.find((p) => p.id === value)?.name ?? "Project";
}

/**
 * One title in the peek carousel. Fades + scales relative to the
 * pager's continuous `progress` (current page index + offset) so the
 * focused title stays prominent during the swipe.
 */
function TitleItem({
  label,
  index,
  itemW,
  progress,
}: {
  label: string;
  index: number;
  itemW: number;
  progress: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => {
    const distance = Math.abs(progress.value - index);
    const opacity = interpolate(distance, [0, 1], [1, 0.35], Extrapolation.CLAMP);
    const scale = interpolate(distance, [0, 1], [1, 0.88], Extrapolation.CLAMP);
    return { opacity, transform: [{ scale }] };
  });

  return (
    <View
      style={{ width: itemW }}
      className="items-center justify-center py-1"
    >
      <Animated.Text
        className="text-foreground text-3xl font-semibold"
        numberOfLines={1}
        ellipsizeMode="tail"
        style={style}
      >
        {label}
      </Animated.Text>
    </View>
  );
}

/**
 * Native horizontal pager — one page per project (plus an "All" page
 * up front). The whole list animates across when the user swipes.
 *
 * Above the pager, a title carousel shows the next/previous project
 * peeking ~56px from each side. Its translate is driven by the
 * PagerView's `onPageScroll` (`position + offset` → continuous
 * progress 0..N-1) so the hint stays in sync with the page drag.
 *
 * `filters.project === null` ("No project" via the filter sheet) isn't
 * in the cycle by design — the pager anchors to All in that case.
 */
export function ProjectPager({
  projects,
  currentProject,
  onSelectProject,
  renderPage,
}: ProjectPagerProps) {
  const { width: screenW } = useWindowDimensions();
  const itemW = columnWidth(screenW);
  // Side padding centers the focused column in the viewport. With
  // itemW = screenW/2, sidePad = screenW/4 — the next column then
  // starts at viewport center + itemW/2 and extends past the right
  // edge, so its centered text peeks exactly halfway.
  const sidePad = Math.max(0, (screenW - itemW) / 2);

  // Same alphabetical order the Tasks tab uses for grouping so swipe
  // order matches the mental model the user already sees there.
  const sortedProjects = useMemo(
    () =>
      [...(projects ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [projects],
  );

  const cycle = useMemo<ProjectFilterValue[]>(
    () => [undefined, ...sortedProjects.map((p) => p.id)],
    [sortedProjects],
  );

  const currentIdx = useMemo(() => {
    const idx = cycle.findIndex((v) => v === currentProject);
    return idx >= 0 ? idx : 0;
  }, [cycle, currentProject]);

  const pagerRef = useRef<PagerView>(null);
  const progress = useSharedValue(currentIdx);

  // Keep the pager in sync when the project changes from outside the
  // pager (filter sheet, external links). setPage emits onPageScroll
  // natively, which drags the carousel along for free.
  useEffect(() => {
    pagerRef.current?.setPage(currentIdx);
  }, [currentIdx]);

  const handlePageScroll = (e: PagerViewOnPageScrollEvent) => {
    progress.value = e.nativeEvent.position + e.nativeEvent.offset;
  };

  const handlePageSelected = (e: PagerViewOnPageSelectedEvent) => {
    const next = cycle[e.nativeEvent.position];
    if (next !== currentProject) onSelectProject(next);
  };

  const titleRowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -progress.value * itemW }],
  }));

  return (
    <View style={{ flex: 1 }}>
      <View style={{ overflow: "hidden" }}>
        <Animated.View
          style={[
            { flexDirection: "row", paddingHorizontal: sidePad },
            titleRowStyle,
          ]}
        >
          {cycle.map((value, i) => (
            <TitleItem
              key={String(value ?? "__all__")}
              label={projectLabel(value, sortedProjects)}
              index={i}
              itemW={itemW}
              progress={progress}
            />
          ))}
        </Animated.View>
      </View>

      <PagerView
        ref={pagerRef}
        style={{ flex: 1 }}
        initialPage={currentIdx}
        onPageScroll={handlePageScroll}
        onPageSelected={handlePageSelected}
        // Keep just the active page mounted — adjacent pages render
        // lazily on first scroll so we don't pay N×list cost up front.
        offscreenPageLimit={1}
      >
        {cycle.map((value) => (
          <View key={String(value ?? "__all__")} style={{ flex: 1 }}>
            {renderPage(value)}
          </View>
        ))}
      </PagerView>
    </View>
  );
}
