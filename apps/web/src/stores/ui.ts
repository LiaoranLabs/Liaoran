import { create } from "zustand";

export type PendingChat = {
  agentId: string;
  agentName: string;
} | null;

type UiState = {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  cardDetailId: string | null;
  openCardDetail: (cardId: string) => void;
  closeCardDetail: () => void;
  pendingChat: PendingChat;
  openNewChat: (agentId: string, agentName: string) => void;
  closeNewChat: () => void;
};

export const useUiStore = create<UiState>((set) => ({
  sidebarOpen: true,
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  cardDetailId: null,
  openCardDetail: (cardId) => set({ cardDetailId: cardId }),
  closeCardDetail: () => set({ cardDetailId: null }),
  pendingChat: null,
  openNewChat: (agentId, agentName) => set({ pendingChat: { agentId, agentName } }),
  closeNewChat: () => set({ pendingChat: null }),
}));
