import { Tabs } from "expo-router";
import { Calendar, CalendarCheck, Inbox, Settings as SettingsIcon } from "lucide-react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Fab } from "../../src/components/fab";

export default function TabsLayout() {
  return (
    // Top inset only — Tabs handles the bottom tab-bar height itself.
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
          name="inbox"
          options={{
            title: "Inbox",
            tabBarIcon: ({ color, size }) => <Inbox color={color} size={size} />,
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
      <Fab />
    </SafeAreaView>
  );
}
