import { Tabs } from "expo-router";
import {
  Calendar,
  CalendarCheck,
  Inbox,
  ListTodo,
  Settings as SettingsIcon,
} from "lucide-react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LiquidTabBar } from "../../src/components/liquid-tab-bar";
import { SyncStatusBar } from "../../src/components/sync-status-bar";
import { useI18n } from "../../src/lib/i18n";
import { ThemeConsumer } from "../../src/styles/themes/theme-provider";
import type { Theme } from "../../src/styles/themes/colors";

// The task-create FAB is rendered at the root layout (see <TabsFab/> in
// app/_layout.tsx) so it sits outside this navigator's subtree.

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
  const { t } = useI18n();

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top"]}>
      <Tabs
        tabBar={(props) => (
          <>
            <SyncStatusBar />
            <LiquidTabBar {...props} theme={theme} />
          </>
        )}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: theme.colors.background },
        }}
      >
        <Tabs.Screen
          name="inbox"
          options={{
            title: t("sidebar.inbox"),
            tabBarIcon: ({ color, size }) => (
              <Inbox color={color} size={Math.max(size, 23)} />
            ),
          }}
        />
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
          name="settings"
          options={{
            title: t("settings.title"),
            tabBarIcon: ({ color, size }) => (
              <SettingsIcon color={color} size={Math.max(size, 23)} />
            ),
          }}
        />
      </Tabs>
    </SafeAreaView>
  );
}
