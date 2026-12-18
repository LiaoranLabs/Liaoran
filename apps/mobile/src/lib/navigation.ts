import { isRunningInExpoGo } from "expo";
import { router } from "expo-router";
import { Platform } from "react-native";
import type { Theme } from "../styles/themes/colors";

type FallbackRoute = Parameters<typeof router.replace>[0];

const isIOSExpoGo = Platform.OS === "ios" && isRunningInExpoGo();

export function getStackScreenOptions(theme: Theme) {
  return {
    headerShown: false,
    contentStyle: { backgroundColor: theme.colors.background },
    ...(isIOSExpoGo ? {} : { statusBarStyle: theme.statusBarStyle }),
  };
}

export function safeBack(fallback: FallbackRoute = "/(tabs)/today") {
  if (router.canGoBack()) {
    router.back();
    return;
  }

  router.replace(fallback);
}

export function openAgentTerminal(agentTaskId: string) {
  router.push({
    pathname: "/agents/tasks/[agentTaskId]/terminal",
    params: { agentTaskId },
  });
}
