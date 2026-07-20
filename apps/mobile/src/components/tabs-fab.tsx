import { router, useSegments } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { captureRoute } from "../lib/capture-route";
import {
  projectIdsToCreateProject,
  type ProjectFilterSelection,
} from "../lib/task-filters";
import { useGlobalProjectIds } from "../stores/project-store";
import { Fab } from "./fab";
import {
  TAB_BAR_CONTENT_HEIGHT,
  tabBarBottomInset,
} from "./liquid-tab-bar";

// Tabs that show the task-create FAB; all others default to hidden.
const TABS_WITH_FAB = new Set(["tasks", "today", "inbox"]);
// Gap between the FAB and the top edge of the tab bar.
const FAB_GAP = 16;

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

function isProjectTaskTab(tab: string | undefined): boolean {
  return tab === "tasks" || tab === "today" || tab === "inbox";
}

function fabRouteForTab(
  tab: string | undefined,
  currentProjectIds: ProjectFilterSelection,
): string {
  // Today's FAB pre-fills dueDate=end-of-today so the new task lands in
  // Today's filter without a trip to the detail view.
  return captureRoute({
    dueDate: tab === "today" ? endOfToday() : null,
    project: isProjectTaskTab(tab)
      ? projectIdsToCreateProject(currentProjectIds)
      : undefined,
  });
}

/**
 * The task-create FAB, rendered at the ROOT — outside the tab navigator's
 * subtree — so switching tabs never re-composites or remounts it (the
 * source of the flicker and position jump when it lived inside the (tabs)
 * layout). It owns its own `useSegments` subscription, so only this
 * overlay re-renders on navigation, and it stays hidden whenever a
 * non-tab route (a modal / sheet) is on top.
 */
export function TabsFab() {
  const segments = useSegments();
  const currentProjectIds = useGlobalProjectIds();
  const insets = useSafeAreaInsets();

  const inTabs = segments[0] === "(tabs)";
  const activeTab = inTabs ? segments[segments.length - 1] : undefined;
  const visible = inTabs && TABS_WITH_FAB.has(activeTab ?? "");

  return (
    <Fab
      hidden={!visible}
      bottomOffset={tabBarBottomInset(insets.bottom) + TAB_BAR_CONTENT_HEIGHT + FAB_GAP}
      onPress={() => router.push(fabRouteForTab(activeTab, currentProjectIds))}
    />
  );
}
