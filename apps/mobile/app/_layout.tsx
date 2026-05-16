// MUST be the first import — patches globalThis.crypto.randomUUID so
// TanStack DB collections can instantiate on Hermes. Any import below
// that transitively loads a collection (e.g. through a route file)
// depends on this running first.
import "../src/lib/crypto-polyfill";

import "../global.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { queryClient } from "../src/query-client";

// Required by expo-web-browser to complete any pending auth session
// that landed via the system browser's redirect.
WebBrowser.maybeCompleteAuthSession();

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <Stack screenOptions={{ headerShown: false }}>
        {/* Route groups (auth) and (tabs) auto-route; no Stack.Screen
            needed for them. Only declare `capture` explicitly so it
            gets the modal presentation. */}
        <Stack.Screen
          name="capture"
          options={{
            presentation: "modal",
            animation: "slide_from_bottom",
          }}
        />
      </Stack>
    </QueryClientProvider>
  );
}
