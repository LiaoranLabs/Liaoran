import { Tabs, useSegments } from "expo-router";
import { Calendar, CalendarCheck, ListTodo, Settings as SettingsIcon } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  CaptureSheet,
  type CaptureDefaults,
} from "../../src/components/capture-sheet";
import { Fab } from "../../src/components/fab";
import { CaptureProvider } from "../../src/lib/capture-context";

function endOfToday(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

function fabDefaultsForTab(tab: string | undefined): CaptureDefaults {
  // Today's FAB pre-fills dueDate so the new task lands in Today's
  // filter (open + dueDate ≤ end-of-today) without an extra trip to
  // detail view.
  if (tab === "today") return { dueDate: endOfToday() };
  return {};
}

// FAB is hidden on tabs that have their own affordance for adding
// tasks. Calendar uses per-day "+" buttons in section headers so the
// new task lands on the date the user is looking at.
const TABS_WITHOUT_FAB = new Set(["calendar"]);

export default function TabsLayout() {
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureDefaults, setCaptureDefaults] = useState<CaptureDefaults>({});
  const segments = useSegments();
  // segments inside (tabs) is e.g. ["(tabs)", "today"]; the last
  // segment is the current tab.
  const activeTab = segments[segments.length - 1];

  // Screens call useCapture().open({ dueDate }) to add a task with
  // context-specific defaults — e.g. Calendar's per-day "+" button.
  const openCapture = useCallback((defaults?: CaptureDefaults) => {
    setCaptureDefaults(defaults ?? {});
    setCaptureOpen(true);
  }, []);

  const captureContext = useMemo(
    () => ({ open: openCapture }),
    [openCapture],
  );

  function onFabPress() {
    openCapture(fabDefaultsForTab(activeTab));
  }

  return (
    // Top inset only — Tabs handles the bottom tab-bar height itself.
    <CaptureProvider value={captureContext}>
      <SafeAreaView className="flex-1 bg-background" edges={["top"]}>
        <Tabs
          screenOptions={{
            headerShown: false,
            tabBarActiveTintColor: "#5e6ad2",
            tabBarInactiveTintColor: "#8a8f98",
            tabBarStyle: {
              backgroundColor: "#0f1011",
              borderTopColor: "rgba(255,255,255,0.08)",
            },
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
              tabBarIcon: ({ color, size }) => <ListTodo color={color} size={size} />,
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
            name="settings"
            options={{
              title: "Settings",
              tabBarIcon: ({ color, size }) => (
                <SettingsIcon color={color} size={size} />
              ),
            }}
          />
        </Tabs>
        {!TABS_WITHOUT_FAB.has(activeTab ?? "") && <Fab onPress={onFabPress} />}
        <CaptureSheet
          open={captureOpen}
          onClose={() => setCaptureOpen(false)}
          defaults={captureDefaults}
        />
      </SafeAreaView>
    </CaptureProvider>
  );
}
