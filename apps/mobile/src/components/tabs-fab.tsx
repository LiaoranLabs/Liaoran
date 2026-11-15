import { router, useSegments } from "expo-router";
import { getAppTab } from "../auth/route-guard";
import { useSpaceSnapshot } from "../stores/space-store";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { captureRoute } from "../lib/capture-route";
import {
  projectIdsToCreateProject,
  type ProjectFilterSelection,
} from "../lib/task-filters";
import { useGlobalProjectIds } from "../stores/project-store";
import { Fab } from "./fab";
import { TAB_BAR_CONTENT_HEIGHT, tabBarBottomInset } from "./liquid-tab-bar";

const TABS_WITH_FAB = new Set(["tasks", "today", "inbox"]);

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
  return captureRoute({
    dueDate: tab === "today" ? endOfToday() : null,
    project: isProjectTaskTab(tab)
      ? projectIdsToCreateProject(currentProjectIds)
      : undefined,
  });
}

export function TabsFab() {
  const { space, switching } = useSpaceSnapshot();
  const tab = getAppTab(useSegments());
  const currentProjectIds = useGlobalProjectIds();
  const insets = useSafeAreaInsets();

  const inTabs = tab !== null;
  const activeTab = tab ?? undefined;
  const visible =
    inTabs &&
    !switching &&
    space?.role !== "viewer" &&
    TABS_WITH_FAB.has(activeTab ?? "");

  return (
    <Fab
      hidden={!visible}
      bottomOffset={
        tabBarBottomInset(insets.bottom) + TAB_BAR_CONTENT_HEIGHT + FAB_GAP
      }
      onPress={() => router.push(fabRouteForTab(activeTab, currentProjectIds))}
    />
  );
}
