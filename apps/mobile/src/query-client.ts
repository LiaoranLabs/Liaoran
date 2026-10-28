import { focusManager, QueryClient } from "@tanstack/react-query";
import { AppState, Platform } from "react-native";

if (Platform.OS !== "web") {
  focusManager.setEventListener((onFocus) => {
    onFocus(AppState.currentState === "active");
    const subscription = AppState.addEventListener("change", (state) => {
      onFocus(state === "active");
    });
    return () => subscription.remove();
  });
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60,
      retry: 1,
    },
  },
});
