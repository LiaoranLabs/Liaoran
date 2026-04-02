import { create } from "zustand";

type UiState = {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  cardDetailId: string | null;
  openCardDetail: (cardId: string) => void;
  closeCardDetail: () => void;
};

export const useUiStore = create<UiState>((set) => ({
  sidebarOpen: true,
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  cardDetailId: null,
  openCardDetail: (cardId) => set({ cardDetailId: cardId }),
  closeCardDetail: () => set({ cardDetailId: null }),
}));
