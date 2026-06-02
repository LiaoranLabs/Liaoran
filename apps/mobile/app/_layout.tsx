// Polyfills must run before partysocket/agents/TanStack DB load.
import "../src/lib/crypto-polyfill";
import "partysocket/event-target-polyfill";
import "../src/lib/web-event-polyfills";
import "../src/lib/agent-resolvers";

import "../global.css";
import { CollectionProvider } from "@liaoran/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { vars } from "nativewind";
import { useEffect } from "react";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { resolveInitialBearer } from "../src/auth/bootstrap";
import {
  commentsCollection,
  loadCommentsForTask,
} from "../src/collections/comments";
import { labelsCollection } from "../src/collections/labels";
import { projectsCollection } from "../src/collections/projects";
import { sectionsCollection } from "../src/collections/sections";
import { tasksCollection } from "../src/collections/tasks";
import { queryClient } from "../src/query-client";
import { I18nProvider } from "../src/lib/i18n";
import {
  useTaskReminderNotificationObserver,
  useTaskReminderReconciler,
} from "../src/lib/task-reminder-notifications";
import { registerRemotePushToken } from "../src/lib/push-token-registration";
import { useWsConnection } from "../src/lib/use-ws";
import { ThemeConsumer, ThemeProvider } from "../src/styles/themes/theme-provider";
import type { Theme } from "../src/styles/themes/colors";

WebBrowser.maybeCompleteAuthSession();

// Lives inside QueryClientProvider so any future query-cache touches
// from realtime events stay scoped. Returns null — it only owns the
// WebSocket lifecycle.
function RealtimeBridge() {
  useWsConnection();
  return null;
}

function AuthBootstrapBridge() {
  useEffect(() => {
    void resolveInitialBearer().catch(() => undefined);
  }, []);
  return null;
}

function TaskReminderBridge() {
  useTaskReminderNotificationObserver();
  useTaskReminderReconciler();
  return null;
}

function PushRegistrationBridge() {
  useEffect(() => {
    void registerRemotePushToken().catch(() => undefined);
  }, []);
  return null;
}

export default function RootLayout() {
  return (
    <I18nProvider>
      <ThemeProvider>
        <ThemeConsumer>
          {(context) => {
            if (!context) return null;
            return <ThemedRootLayout theme={context.theme} />;
          }}
        </ThemeConsumer>
      </ThemeProvider>
    </I18nProvider>
  );
}

function ThemedRootLayout({ theme }: { theme: Theme }) {
  // RN has no document cascade, so CSS variables must be injected on
  // a regular React Native node via `vars({...})`. Keep RNGH's root
  // view focused on gesture coordination, and let the inner View own
  // theme variables for Tailwind descendants.
  const themeStyle = vars(theme.nativeVars);
  const bg = theme.colors.background;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View style={[{ flex: 1, backgroundColor: bg }, themeStyle]}>
        <StatusBar style={theme.statusBarStyle} />
        <SafeAreaProvider>
          <KeyboardProvider>
            <QueryClientProvider client={queryClient}>
              <CollectionProvider
                value={{
                  tasks: tasksCollection,
                  projects: projectsCollection,
                  sections: sectionsCollection,
                  labels: labelsCollection,
                  comments: commentsCollection,
                  loaders: { loadCommentsForTask },
                }}
              >
                <AuthBootstrapBridge />
                <RealtimeBridge />
                <TaskReminderBridge />
                <PushRegistrationBridge />
                <Stack
                  screenOptions={{
                    headerShown: false,
                    // Native screen container backgrounds — exposed by iOS
                    // over-scroll bounce and sheet/modal slide-in transitions.
                    contentStyle: { backgroundColor: bg },
                  }}
                >
                  <Stack.Screen
                    name="tasks/[id]"
                    options={{
                      presentation: "modal",
                      animation: "slide_from_bottom",
                    }}
                  />
                  {/* Native bottom sheets — iOS UISheetPresentationController
                    (drag between detents, drag-to-dismiss) and Android
                    BottomSheetDialogFragment. Sheet props are iOS-only;
                    Android falls back to a standard bottom sheet. */}
                  <Stack.Screen
                    name="capture"
                    options={{
                      presentation: "formSheet",
                      sheetAllowedDetents: [0.55, 1.0],
                      sheetGrabberVisible: true,
                      sheetCornerRadius: 24,
                      sheetExpandsWhenScrolledToEdge: true,
                      contentStyle: { backgroundColor: bg },
                    }}
                  />
                  <Stack.Screen
                    name="filter"
                    options={{
                      presentation: "formSheet",
                      sheetAllowedDetents: [0.6, 1.0],
                      sheetGrabberVisible: true,
                      sheetCornerRadius: 24,
                      sheetExpandsWhenScrolledToEdge: true,
                      contentStyle: { backgroundColor: bg },
                    }}
                  />
                </Stack>
              </CollectionProvider>
            </QueryClientProvider>
          </KeyboardProvider>
        </SafeAreaProvider>
      </View>
    </GestureHandlerRootView>
  );
}
