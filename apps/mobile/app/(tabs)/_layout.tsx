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
import { useThemeColors } from "../../src/styles/themes/use-theme-colors";

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

function fabRouteForTab(tab: string | undefined): string {
  // Today's FAB pre-fills dueDate=end-of-today so the new task lands
  // in Today's filter without a trip to the detail view.
  if (tab === "today") {
    return `/capture?dueDate=${encodeURIComponent(endOfToday().toISOString())}`;
  }
  return "/capture";
}

// FAB is hidden on tabs without a task-create affordance (Calendar
// has per-day "+" buttons; Workspace is a file browser, no task auth).
const TABS_WITHOUT_FAB = new Set(["calendar", "workspace"]);

export default function TabsLayout() {
  const segments = useSegments();
  const activeTab = segments[segments.length - 1];
  const c = useThemeColors();

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top"]}>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: c.primary,
          tabBarInactiveTintColor: c.mutedForeground,
          tabBarStyle: {
            backgroundColor: c.background,
            borderTopColor: c.border,
          },
          // Tabs renders each route into its own scene container; without
          // a background the iOS overscroll bounce flashes white below
          // any per-screen background. Pin it to the theme bg.
          sceneStyle: { backgroundColor: c.background },
        }}
      >
        <Tabs.Screen
          name="today"
          options={{
            title: "Today",
            tabBarIcon: ({ color, size }) => (
              <CalendarCheck color={color} size={size} />
            ),
          }}
        />
        <Tabs.Screen
          name="tasks"
          options={{
            title: "Tasks",
            tabBarIcon: ({ color, size }) => (
              <ListTodo color={color} size={size} />
            ),
          }}
        />
        <Tabs.Screen
          name="calendar"
          options={{
            title: "Calendar",
            tabBarIcon: ({ color, size }) => (
              <Calendar color={color} size={size} />
            ),
          }}
        />
        <Tabs.Screen
          name="workspace"
          options={{
            title: "Files",
            tabBarIcon: ({ color, size }) => (
              <FolderTree color={color} size={size} />
            ),
          }}
        />
        <Tabs.Screen
          name="settings"
          options={{
            title: "Settings",
            tabBarIcon: ({ color, size }) => (
              <SettingsIcon color={color} size={size} />
            ),
          }}
        />
      </Tabs>
      {!TABS_WITHOUT_FAB.has(activeTab ?? "") && (
        <Fab onPress={() => router.push(fabRouteForTab(activeTab))} />
      )}
    </SafeAreaView>
  );
}
