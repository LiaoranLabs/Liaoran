// Polyfills must run before partysocket/agents/TanStack DB load.
import "../src/lib/crypto-polyfill";
import "partysocket/event-target-polyfill";
import "../src/lib/web-event-polyfills";
import "../src/lib/agent-resolvers";

import "../global.css";
import { CollectionProvider } from "@liaoran/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import { router, Stack, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { vars } from "nativewind";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Platform, StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { resolveInitialAccessToken } from "../src/auth/bootstrap";
import {
  decideAuthRoute,
  getAuthRouteKey,
  isPublicAuthRoute,
  type AuthRouteStatus,
} from "../src/auth/route-guard";
import {
  commentsCollection,
  loadCommentsForTask,
} from "../src/collections/comments";
import { labelsCollection } from "../src/collections/labels";
import { projectsCollection } from "../src/collections/projects";
import { sectionsCollection } from "../src/collections/sections";
import { tasksCollection } from "../src/collections/tasks";
import { SyncStatusPill } from "../src/components/sync-status-pill";
import { TabsFab } from "../src/components/tabs-fab";
import { bootOffline } from "../src/offline/runtime";
import { queryClient } from "../src/query-client";
import { I18nProvider } from "../src/lib/i18n";
import {
  useTaskReminderCleanup,
  useTaskReminderNotificationObserver,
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

// Blocks the app shell until the persisted offline snapshot has
// hydrated and the mutation outbox has replayed pending edits over it
// — otherwise an offline cold start briefly renders an empty task
// list. bootOffline() is a local file read, so the gate is invisible
// in practice; failures fall through to online-only behavior.
function OfflineBootGate({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void bootOffline()
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (!ready) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator />
      </View>
    );
  }
  return <>{children}</>;
}

function AuthRouteGate() {
  const segments = useSegments();
  const routeKey = getAuthRouteKey(segments);
  const publicRoute = isPublicAuthRoute(segments);
  const redirectedRouteKey = useRef<string | null>(null);
  const [auth, setAuth] = useState<{
    status: AuthRouteStatus;
    routeKey: string | null;
  }>({ status: "checking", routeKey: null });
  const decision = decideAuthRoute({
    segments,
    status: auth.status,
    checkedRouteKey: auth.routeKey,
  });

  useEffect(() => {
    if (!publicRoute) return;

    setAuth((current) =>
      current.status === "checking" && current.routeKey === null
        ? current
        : { status: "checking", routeKey: null },
    );
  }, [publicRoute]);

  useEffect(() => {
    if (publicRoute) return;

    let cancelled = false;
    void resolveInitialAccessToken()
      .then((token) => {
        if (!cancelled) {
          setAuth({ status: token ? "signed-in" : "signed-out", routeKey });
        }
      })
      .catch(() => {
        if (!cancelled) setAuth({ status: "signed-out", routeKey });
      });

    return () => {
      cancelled = true;
    };
  }, [publicRoute, routeKey]);

  useEffect(() => {
    if (decision !== "redirect-login") {
      redirectedRouteKey.current = null;
      return;
    }

    if (redirectedRouteKey.current === routeKey) return;
    redirectedRouteKey.current = routeKey;
    router.replace("/(auth)/login");
  }, [decision, routeKey]);

  if (decision === "allow") return null;

  return (
    <View
      className="items-center justify-center bg-background"
      style={styles.authRouteOverlay}
    >
      <ActivityIndicator />
    </View>
  );
}

function TaskReminderBridge() {
  useTaskReminderNotificationObserver();
  useTaskReminderCleanup();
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

const SHEET_CORNER_RADIUS = 24;

function ThemedRootLayout({ theme }: { theme: Theme }) {
  // RN has no document cascade, so CSS variables must be injected on
  // a regular React Native node via `vars({...})`. Keep RNGH's root
  // view focused on gesture coordination, and let the inner View own
  // theme variables for Tailwind descendants.
  const themeStyle = vars(theme.nativeVars);
  const bg = theme.colors.background;
  const taskDetailScreenOptions =
    Platform.OS === "android"
      ? {
          // Android native-stack `modal` does not provide iOS-style
          // pull-down dismiss; formSheet gives it the same draggable
          // bottom-sheet behavior as the capture route.
          presentation: "formSheet" as const,
          sheetAllowedDetents: [1.0],
          sheetInitialDetentIndex: "last" as const,
          sheetCornerRadius: SHEET_CORNER_RADIUS,
          contentStyle: { backgroundColor: bg },
        }
      : {
          // iOS inherits contentStyle from the parent Stack's screenOptions —
          // if that default is removed, add contentStyle: { backgroundColor: bg } here.
          presentation: "modal" as const,
          animation: "slide_from_bottom" as const,
        };
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View
        style={[{ flex: 1, backgroundColor: bg, position: "relative" }, themeStyle]}
      >
        <StatusBar style={theme.statusBarStyle} />
        <SafeAreaProvider>
          <KeyboardProvider>
            <QueryClientProvider client={queryClient}>
              <OfflineBootGate>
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
                <RealtimeBridge />
                <TaskReminderBridge />
                <PushRegistrationBridge />
                <AuthRouteGate />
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
                    options={taskDetailScreenOptions}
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
                      sheetCornerRadius: SHEET_CORNER_RADIUS,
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
                      sheetCornerRadius: SHEET_CORNER_RADIUS,
                      sheetExpandsWhenScrolledToEdge: true,
                      contentStyle: { backgroundColor: bg },
                    }}
                  />
                </Stack>
                {/* Rendered outside <Stack> so the task-create FAB sits
                  above the whole navigator and never re-composites /
                  flickers on tab switches; it self-hides off the tabs. */}
                <TabsFab />
                <SyncStatusPill />
              </CollectionProvider>
              </OfflineBootGate>
            </QueryClientProvider>
          </KeyboardProvider>
        </SafeAreaProvider>
      </View>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  authRouteOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1,
  },
});
