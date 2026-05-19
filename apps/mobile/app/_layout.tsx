// Polyfills must run before partysocket/agents/TanStack DB load.
import "../src/lib/crypto-polyfill";
import "partysocket/event-target-polyfill";
import "../src/lib/web-event-polyfills";
import "../src/lib/agent-resolvers";

import "../global.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { queryClient } from "../src/query-client";
import { useWsConnection } from "../src/lib/use-ws";

WebBrowser.maybeCompleteAuthSession();

// Lives inside QueryClientProvider so any future query-cache touches
// from realtime events stay scoped. Returns null — it only owns the
// WebSocket lifecycle.
function RealtimeBridge() {
  useWsConnection();
  return null;
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar style="light" />
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <RealtimeBridge />
          <Stack
            screenOptions={{
              headerShown: false,
              // Without this, the iOS native screen container behind a
              // ScrollView is the system default (white). Over-scroll
              // bounce, sheet-presentation slide-in, and animated route
              // transitions all expose it as a white flash. Matching
              // the theme bg here keeps every screen edge-to-edge dark.
              contentStyle: { backgroundColor: "#0f1011" },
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
                // Without this the sheet container exposes the system
                // default background (white in light mode) around the
                // route's content; set it so the dark theme extends
                // edge-to-edge inside the sheet.
                contentStyle: { backgroundColor: "#0f1011" },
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
                contentStyle: { backgroundColor: "#0f1011" },
              }}
            />
            <Stack.Screen
              name="picker/date"
              options={{
                presentation: "formSheet",
                sheetAllowedDetents: [0.7, 1.0],
                sheetGrabberVisible: true,
                sheetCornerRadius: 24,
                sheetExpandsWhenScrolledToEdge: true,
                contentStyle: { backgroundColor: "#0f1011" },
              }}
            />
          </Stack>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
