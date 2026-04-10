import type { ChatSidebarMode } from "@/stores/chat";

interface ActiveChatSummary {
  projectId: string;
  agentId: string;
  agentName: string;
}

export function getActiveProjectChatState(
  projectId: string | undefined,
  activeChat: ActiveChatSummary | null,
  sidebarMode: ChatSidebarMode,
) {
  if (!projectId || !activeChat || activeChat.projectId !== projectId) {
    return null;
  }

  const isCollapsed = sidebarMode === "collapsed";

  return {
    agentName: activeChat.agentName,
    toggleLabel: isCollapsed ? "Expand chat sidebar" : "Collapse chat sidebar",
    toggleTitle: `${isCollapsed ? "Expand" : "Collapse"} chat with ${activeChat.agentName}`,
  };
}
