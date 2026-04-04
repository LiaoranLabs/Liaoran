import { create } from "zustand";

interface ChatState {
  /** Currently open chat — null means closed */
  activeChat: { projectId: string; agentId: string; agentName: string } | null;
  openChat: (projectId: string, agentId: string, agentName: string) => void;
  closeChat: () => void;
}

export const useChatStore = create<ChatState>((set) => ({
  activeChat: null,
  openChat: (projectId, agentId, agentName) =>
    set({ activeChat: { projectId, agentId, agentName } }),
  closeChat: () => set({ activeChat: null }),
}));
