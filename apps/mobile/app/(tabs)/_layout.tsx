import { router, Tabs, useSegments } from "expo-router";
import {
  Calendar,
  CalendarCheck,
  FolderTree,
  ListTodo,
  Settings as SettingsIcon,
} from "lucide-react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Fab } from "../../src/components/fab";
import { captureRoute } from "../../src/lib/capture-route";
import { useI18n } from "../../src/lib/i18n";
import { platformMetrics } from "../../src/styles/platform-metrics";
import {
  projectIdsToCreateProject,
  type ProjectFilterSelection,
} from "../../src/lib/task-filters";
import { useGlobalProjectIds } from "../../src/stores/project-store";
import { ThemeConsumer } from "../../src/styles/themes/theme-provider";
import type { Theme } from "../../src/styles/themes/colors";

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

function isProjectTaskTab(tab: string | undefined): boolean {
  return tab === "tasks" || tab === "today";
}

function fabRouteForTab(
  tab: string | undefined,
  currentProjectIds: ProjectFilterSelection,
): string {
  // Today's FAB pre-fills dueDate=end-of-today so the new task lands
  // in Today's filter without a trip to the detail view.
  return captureRoute({
    dueDate: tab === "today" ? endOfToday() : null,
    project: isProjectTaskTab(tab)
      ? projectIdsToCreateProject(currentProjectIds)
      : undefined,
  });
}

// FAB is hidden on tabs without a task-create affordance (Calendar
// has per-day "+" buttons; Workspace is a file browser, no task auth).
const TABS_WITHOUT_FAB = new Set(["calendar", "workspace"]);

export default function TabsLayout() {
  return (
    <ThemeConsumer>
      {(context) => {
        if (!context) return null;
        return <ThemedTabsLayout theme={context.theme} />;
      }}
    </ThemeConsumer>
  );
}

function ThemedTabsLayout({ theme }: { theme: Theme }) {
  const segments = useSegments();
  const activeTab = segments[segments.length - 1];
  const currentProjectIds = useGlobalProjectIds();
  const { t } = useI18n();
  const tabBar = platformMetrics.tabBar;

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top"]}>
      <Tabs
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: theme.colors.background },
          tabBarActiveTintColor: theme.colors.primary,
          tabBarInactiveTintColor: theme.colors.mutedForeground,
          tabBarLabelPosition: "below-icon",
          tabBarShowLabel: true,
          tabBarLabelStyle: {
            fontSize: 12,
            fontWeight: "600",
          },
          tabBarStyle: {
            backgroundColor: theme.colors.card,
            borderTopColor: theme.colors.border,
            ...tabBar.style,
          },
          tabBarItemStyle: tabBar.itemStyle,
        }}
      >
        <Tabs.Screen
          name="today"
          options={{
            title: t("sidebar.today"),
            tabBarIcon: ({ color, size }) => (
              <CalendarCheck color={color} size={Math.max(size, 23)} />
            ),
          }}
        />
        <Tabs.Screen
          name="tasks"
          options={{
            title: t("command.section.tasks"),
            tabBarIcon: ({ color, size }) => (
              <ListTodo color={color} size={Math.max(size, 23)} />
            ),
          }}
        />
        <Tabs.Screen
          name="calendar"
          options={{
            title: t("sidebar.calendar"),
            tabBarIcon: ({ color, size }) => (
              <Calendar color={color} size={Math.max(size, 23)} />
            ),
          }}
        />
        <Tabs.Screen
          name="workspace"
          options={{
            title: t("sidebar.files"),
            tabBarIcon: ({ color, size }) => (
              <FolderTree color={color} size={Math.max(size, 23)} />
            ),
          }}
        />
        <Tabs.Screen
          name="settings"
          options={{
            title: t("sidebar.settings"),
            tabBarIcon: ({ color, size }) => (
              <SettingsIcon color={color} size={Math.max(size, 23)} />
            ),
          }}
        />
      </Tabs>
      {!TABS_WITHOUT_FAB.has(activeTab ?? "") && (
        <Fab
          onPress={() =>
            router.push(fabRouteForTab(activeTab, currentProjectIds))
          }
        />
      )}
    </SafeAreaView>
  );
}
