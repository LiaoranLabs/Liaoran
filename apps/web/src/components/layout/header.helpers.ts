import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";

type ActiveProjectChat = {
  projectId: string;
  agentId: string;
  agentName: string;
};

type ChatSidebarState = "expanded" | "collapsed";

type ActiveProjectChatState = {
  agentName: string;
  toggleLabel: string;
  toggleTitle: string;
};

export function getActiveProjectChatState(
  currentProjectId: string,
  activeChat: ActiveProjectChat | null,
  chatSidebarState: ChatSidebarState,
  localizedDefaultAgentName = "Liaoran",
): ActiveProjectChatState | null {
  if (!activeChat || activeChat.projectId !== currentProjectId) {
    return null;
  }

  const isExpanded = chatSidebarState === "expanded";
  const agentName = localizeDefaultAgentName(
    activeChat.agentName,
    localizedDefaultAgentName,
  );

  return {
    agentName,
    toggleLabel: isExpanded ? "Collapse chat sidebar" : "Expand chat sidebar",
    toggleTitle: `${isExpanded ? "Collapse" : "Expand"} chat with ${agentName}`,
  };
}
