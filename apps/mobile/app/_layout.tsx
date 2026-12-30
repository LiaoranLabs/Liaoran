import "../src/lib/crypto-polyfill";
import "partysocket/event-target-polyfill";
import "../src/lib/web-event-polyfills";

import "../src/lib/intl-relative-time-format-polyfill";
import "../src/lib/agent-resolvers";

import "../global.css";
import { LocalFirstProvider } from "@liaoran/shared";
import { finishWebAppAuthorization } from "@liaoran/shared/util/app-authorization";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { vars } from "nativewind";
import { Platform, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { TaskSwipeRevealOverlay } from "../src/components/task-row";
import { queryClient } from "../src/query-client";
import { I18nProvider } from "../src/lib/i18n";
import { getStackScreenOptions } from "../src/lib/navigation";
import { localDb, offlineRuntime } from "../src/offline/runtime";
import {
  ThemeConsumer,
  ThemeProvider,
} from "../src/styles/themes/theme-provider";
import type { Theme } from "../src/styles/themes/colors";

if (Platform.OS === "web" && typeof window !== "undefined")
  finishWebAppAuthorization();
WebBrowser.maybeCompleteAuthSession();

const localFirstContext = { db: localDb, sync: offlineRuntime };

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
                <Stack screenOptions={getStackScreenOptions(theme)}>
                  <Stack.Screen name="index" />
                  <Stack.Screen
                    name="(auth)/login"
                    options={{ animation: "none" }}
                  />
                  <Stack.Screen name="(app)" options={{ animation: "none" }} />
                </Stack>
              </LocalFirstProvider>
            </QueryClientProvider>
          </KeyboardProvider>
        </SafeAreaProvider>
        <TaskSwipeRevealOverlay />
      </View>
    </GestureHandlerRootView>
  );
}
