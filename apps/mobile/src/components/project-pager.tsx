import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { Text, View } from "react-native";
import PagerView, {
  type PagerViewOnPageSelectedEvent,
} from "react-native-pager-view";
import type { ProjectFilterValue } from "../lib/task-filters";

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
 * Native horizontal pager — one page per project (plus a "No Project"
 * and an "All Tasks" page up front). Title is rendered inside each
 * page so title and list scroll as a single unit, driven entirely by
 * the pager's native swipe.
 *
 * Cycle is circular: swiping right past the last project wraps to
 * "No Project"; swiping left from "No Project" wraps to the last
 * project. The wrap is built by rendering sentinel duplicates at each
 * end of the page list (`[lastReal, ...real, firstReal]`); landing
 * on a sentinel triggers a `setPageWithoutAnimation` to the matching
 * real page — invisible because both pages show the same content.
 */
export function ProjectPager({
  projects,
  currentProject,
  onSelectProject,
  renderPage,
}: ProjectPagerProps) {
  const sortedProjects = useMemo(
    () =>
      [...(projects ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [projects],
  );

  // "No Project" lives to the left of "All Tasks" so users get to it
  // by swiping right-to-left from All — and via the circular wrap
  // when swiping past the last project on the right.
  const realCycle = useMemo<ProjectFilterValue[]>(
    () => [null, undefined, ...sortedProjects.map((p) => p.id)],
    [sortedProjects],
  );
  const realN = realCycle.length;

  // Paged cycle adds sentinel duplicates for circular wrap. Skipped
  // when there's nothing to wrap (a single-item cycle has nowhere to
  // go and the sentinels would render the same content infinitely).
  const pagedCycle = useMemo<ProjectFilterValue[]>(() => {
    if (realN <= 1) return realCycle;
    return [realCycle[realN - 1], ...realCycle, realCycle[0]];
  }, [realCycle, realN]);

  const pagedIdxFromReal = useCallback(
    (realIdx: number) => (realN <= 1 ? realIdx : realIdx + 1),
    [realN],
  );

  const realIdxFromPaged = useCallback(
    (pagedIdx: number): number => {
      if (realN <= 1) return pagedIdx;
      if (pagedIdx === 0) return realN - 1;
      if (pagedIdx === realN + 1) return 0;
      return pagedIdx - 1;
    },
    [realN],
  );

  // Paged index that matches currentProject — `null` when the current
  // selection isn't in the cycle (e.g. projects collection is mid-sync
  // after a network refresh and the id hasn't re-landed yet). When
  // null we leave the pager where it is; previously we fell back to
  // "All Tasks" here, which made the pager flicker between the real
  // project and All every time a network update flushed and re-loaded.
  const targetPagedIdx = useMemo<number | null>(() => {
    const idx = realCycle.findIndex((v) => v === currentProject);
    return idx >= 0 ? pagedIdxFromReal(idx) : null;
  }, [realCycle, currentProject, pagedIdxFromReal]);

  const pagerRef = useRef<PagerView>(null);
  // Set to true when our own onPageSelected handler is the source of
  // a currentProject change — used to short-circuit the sync effect
  // below so it doesn't race the user's in-flight gesture by calling
  // setPage with a target the pager is already heading to.
  const internalChange = useRef(false);
  // Records the paged index we just programmatically jumped to via
  // setPageWithoutAnimation (the sentinel→real wrap). The pager fires
  // a synthetic onPageSelected for that jump on some platforms; we
  // swallow it so it doesn't re-enter the wrap logic.
  const swallowTarget = useRef<number | null>(null);

  // Keep the pager in sync when the project changes from outside the
  // pager (filter sheet, external links). Skips when targetPagedIdx
  // is null so transient "id not in cycle" states from network sync
  // don't yank the pager to a fallback page.
  useEffect(() => {
    if (internalChange.current) {
      internalChange.current = false;
      return;
    }
    if (targetPagedIdx === null) return;
    pagerRef.current?.setPage(targetPagedIdx);
  }, [targetPagedIdx]);

  const handlePageSelected = (e: PagerViewOnPageSelectedEvent) => {
    const pagedIdx = e.nativeEvent.position;

    if (swallowTarget.current === pagedIdx) {
      swallowTarget.current = null;
      return;
    }
    swallowTarget.current = null;

    const realIdx = realIdxFromPaged(pagedIdx);
    const next = realCycle[realIdx];
    if (next !== currentProject) {
      internalChange.current = true;
      onSelectProject(next);
    }

    // Snap from sentinel to matching real page. Both pages render the
    // same content, so the instant jump is invisible to the user.
    if (realN > 1 && (pagedIdx === 0 || pagedIdx === realN + 1)) {
      const target = pagedIdxFromReal(realIdx);
      swallowTarget.current = target;
      pagerRef.current?.setPageWithoutAnimation(target);
    }
  };

  return (
    <PagerView
      ref={pagerRef}
      style={{ flex: 1 }}
      // Only consumed on first mount; later prop changes are ignored
      // by PagerView, so the fallback here is just the starting page.
      initialPage={targetPagedIdx ?? pagedIdxFromReal(1)}
      onPageSelected={handlePageSelected}
      offscreenPageLimit={1}
    >
      {pagedCycle.map((value, pagedI) => (
        <View key={pagedI} style={{ flex: 1 }}>
          <View className="px-4 pt-2 pb-3">
            <Text
              className="text-foreground text-3xl font-semibold"
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {projectLabel(value, sortedProjects)}
            </Text>
          </View>
          <View style={{ flex: 1 }}>{renderPage(value)}</View>
        </View>
      ))}
    </PagerView>
  );
}
