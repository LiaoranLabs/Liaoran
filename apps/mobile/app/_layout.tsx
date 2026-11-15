import "../src/lib/crypto-polyfill";
import "partysocket/event-target-polyfill";
import "../src/lib/web-event-polyfills";

import "../src/lib/intl-relative-time-format-polyfill";
import "../src/lib/agent-resolvers";

import "../global.css";
import { LocalFirstProvider } from "@liaoran/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import { router, Stack, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { vars } from "nativewind";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { resolveInitialAccessToken } from "../src/auth/bootstrap";
import { subscribeSessionInvalidation } from "../src/auth/access-token";
import { useAccessTokenRenewal } from "../src/auth/use-access-token-renewal";
import {
  decideAuthRoute,
  getAuthRouteKey,
  isPublicAuthRoute,
  type AuthRouteStatus,
} from "../src/auth/route-guard";
import { RuntimeLoadingOverlay } from "../src/components/runtime-loading-overlay";
import { TaskSwipeRevealOverlay } from "../src/components/task-row";
import { TaskWorkspace } from "../src/components/task-workspace";
import { queryClient } from "../src/query-client";
import { I18nProvider } from "../src/lib/i18n";
import { localDb, offlineRuntime } from "../src/offline/runtime";
import {
  ThemeConsumer,
  ThemeProvider,
} from "../src/styles/themes/theme-provider";
import type { Theme } from "../src/styles/themes/colors";
import { useSpaceSnapshot } from "../src/stores/space-store";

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

  useAccessTokenRenewal(!publicRoute && auth.status === "signed-in");

  useEffect(
    () =>
      subscribeSessionInvalidation(() => {
        setAuth({ status: "signed-out", routeKey });
      }),
    [routeKey],
  );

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
  const space = useSpaceSnapshot();
  const themeStyle = vars(theme.nativeVars);
  const bg = theme.colors.background;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View
        style={[
          { flex: 1, backgroundColor: bg, position: "relative" },
          themeStyle,
        ]}
      >
        <StatusBar style={theme.statusBarStyle} />
        <SafeAreaProvider>
          <KeyboardProvider>
            <QueryClientProvider client={queryClient}>
              <LocalFirstProvider value={localFirstContext}>
                <AuthRouteGate />
                <TaskWorkspace key={`workspace:${space.epoch}`}>
                  <Stack
                    screenOptions={{
                      headerShown: false,

                      contentStyle: { backgroundColor: bg },
                    }}
                  >
                    <Stack.Screen
                      name="tasks/[id]"
                      options={{ animation: "none" }}
                    />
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
                  </Stack>
                </TaskWorkspace>
                <ProtectedRuntimeMount key={`runtime:${space.epoch}`} />
              </LocalFirstProvider>
            </QueryClientProvider>
          </KeyboardProvider>
        </SafeAreaProvider>
        {space.switching ? <RuntimeLoadingOverlay /> : null}
        <TaskSwipeRevealOverlay />
      </View>
    </GestureHandlerRootView>
  );
}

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
    ...StyleSheet.absoluteFill,
    zIndex: 1,
  },
});
