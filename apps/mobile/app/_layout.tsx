// Polyfills must run before partysocket/agents load.
import "../src/lib/crypto-polyfill";
import "partysocket/event-target-polyfill";
import "../src/lib/web-event-polyfills";
import "../src/lib/agent-resolvers";

import "../global.css";
import { LocalFirstProvider } from "@liaoran/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import { router, Stack, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { vars } from "nativewind";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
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
import { RuntimeLoadingOverlay } from "../src/components/runtime-loading-overlay";
import { TaskSwipeRevealOverlay } from "../src/components/task-row";
import { queryClient } from "../src/query-client";
import { I18nProvider } from "../src/lib/i18n";
import { localDb, offlineRuntime } from "../src/offline/runtime";
import { ThemeConsumer, ThemeProvider } from "../src/styles/themes/theme-provider";
import type { Theme } from "../src/styles/themes/colors";

WebBrowser.maybeCompleteAuthSession();

const AppRuntimeShell = lazy(() => import("../src/offline/offline-shell"));
const localFirstContext = { db: localDb, sync: offlineRuntime };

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
    if (publicRoute || auth.status === "signed-in") return;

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
  }, [auth.status, publicRoute, routeKey]);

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
              <LocalFirstProvider value={localFirstContext}>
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
                <ProtectedRuntimeMount />
              </LocalFirstProvider>
            </QueryClientProvider>
          </KeyboardProvider>
        </SafeAreaProvider>
        {/* Above the navigator, in window space: catches taps outside an open
            swipe pane (dismiss) while keeping the confirm strip tappable. Its
            rect comes from TaskRow's measureInWindow, so it must sit on this
            full-window root view, not inside a safe-area/inset container. */}
        <TaskSwipeRevealOverlay />
      </View>
    </GestureHandlerRootView>
  );
}

// Mounts the lazy runtime shell (offline boot, realtime, push, FAB) only on
// protected routes. Reads segments here — not in ThemedRootLayout — so route
// changes re-render this leaf instead of the whole root tree.
function ProtectedRuntimeMount() {
  const segments = useSegments();
  if (isPublicAuthRoute(segments)) return null;
  return (
    <Suspense fallback={<RuntimeLoadingOverlay />}>
      <AppRuntimeShell />
    </Suspense>
  );
}

const styles = StyleSheet.create({
  authRouteOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1,
  },
});
