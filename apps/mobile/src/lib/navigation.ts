import { router } from "expo-router";

type FallbackRoute = Parameters<typeof router.replace>[0];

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
