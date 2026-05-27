import { useFocusEffect } from "expo-router";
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
import type { Project } from "@liaoran/shared";
import { sortProjectsByOrder } from "@liaoran/shared";
import type { ProjectFilterValue } from "../lib/task-filters";
import { useI18n } from "../lib/i18n";
import { consumeLastSetter } from "../stores/project-store";

interface ProjectPagerProps {
  /** Filter-store tab key the pager belongs to. Used to claim project
   *  changes the matching tab itself initiated (e.g. via the filter
   *  sheet) so they sync immediately even while the tab is unfocused. */
  filterKey: string;
  projects: Project[] | undefined;
  currentProject: ProjectFilterValue;
  onSelectProject: (value: ProjectFilterValue) => void;
  renderPage: (projectValue: ProjectFilterValue) => ReactNode;
}

function projectLabel(
  value: ProjectFilterValue,
  projects: Project[],
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (value === undefined) return t("mobile.project.allTasks");
  if (value === null) return t("mobile.project.noProjectTitle");
  return projects.find((p) => p.id === value)?.name ?? t("mobile.project.fallback");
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
  filterKey,
  projects,
  currentProject,
  onSelectProject,
  renderPage,
}: ProjectPagerProps) {
  const { t } = useI18n();
  const sortedProjects = useMemo(
    () => sortProjectsByOrder(projects ?? []),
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
  // Last known page the pager is on (or has been told to go to).
  // Every setPage / setPageWithoutAnimation call and every
  // onPageSelected event keeps this in sync. The sync effects below
  // check it before issuing setPage so a target we're already on is
  // a no-op — without this, rapid input fans out into redundant
  // setPage calls that pile up on the native pager and eventually
  // wedge expo-go.
  const initialPagedIdx = useMemo(
    () => targetPagedIdx ?? pagedIdxFromReal(1),
    [targetPagedIdx, pagedIdxFromReal],
  );
  const lastSetPageTarget = useRef<number>(initialPagedIdx);

  function maybeSetPage(target: number): void {
    if (lastSetPageTarget.current === target) return;
    lastSetPageTarget.current = target;
    pagerRef.current?.setPage(target);
  }

  // Two sync paths, both deliberately narrow so hidden tabs' pagers
  // stay quiet (the cross-pager cascade that produced the original
  // auto-cycling bug):
  //
  //  1. useFocusEffect — runs when this tab becomes focused (or when
  //     targetPagedIdx changes while it's focused). Picks up the
  //     latest project regardless of who wrote it.
  //  2. useEffect on targetPagedIdx — runs on every change, but only
  //     drives setPage when `consumeLastSetter(filterKey)` returns
  //     true, i.e. the project change was written by THIS tab. That's
  //     the filter-sheet path: the sheet is a formSheet over the tab,
  //     so the tab is unfocused while the user picks; the source-
  //     match lets us sync anyway. Other tabs' writes don't match,
  //     so their hidden pagers don't fire setPage.
  useFocusEffect(
    useCallback(() => {
      if (targetPagedIdx === null) return;
      maybeSetPage(targetPagedIdx);
    }, [targetPagedIdx]),
  );

  useEffect(() => {
    if (targetPagedIdx === null) return;
    if (!consumeLastSetter(filterKey)) return;
    maybeSetPage(targetPagedIdx);
  }, [targetPagedIdx, filterKey]);

  const handlePageSelected = (e: PagerViewOnPageSelectedEvent) => {
    const pagedIdx = e.nativeEvent.position;

    // Sentinel page → wrap to the matching real page WITHOUT touching
    // the store. The setPageWithoutAnimation call fires its own
    // onPageSelected for the real page, and that event is what
    // updates the store. This avoids the double-fire that was racing
    // under rapid input — we no longer track / swallow a target.
    if (realN > 1 && (pagedIdx === 0 || pagedIdx === realN + 1)) {
      const realIdx = realIdxFromPaged(pagedIdx);
      const target = pagedIdxFromReal(realIdx);
      lastSetPageTarget.current = target;
      pagerRef.current?.setPageWithoutAnimation(target);
      return;
    }

    lastSetPageTarget.current = pagedIdx;
    const realIdx = realIdxFromPaged(pagedIdx);
    const next = realCycle[realIdx];
    if (next !== currentProject) onSelectProject(next);
  };

  const pages = useMemo(
    () =>
      pagedCycle.map((value, pagedI) => (
        <View key={pagedI} style={{ flex: 1 }}>
          <View className="px-4 pt-1 pb-2">
            <Text
              className="text-foreground text-xl font-semibold"
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {projectLabel(value, sortedProjects, t)}
            </Text>
          </View>
          <View style={{ flex: 1 }}>{renderPage(value)}</View>
        </View>
      )),
    [pagedCycle, renderPage, sortedProjects, t],
  );

  return (
    <PagerView
      ref={pagerRef}
      style={{ flex: 1 }}
      initialPage={initialPagedIdx}
      onPageSelected={handlePageSelected}
      offscreenPageLimit={1}
    >
      {pages}
    </PagerView>
  );
}
