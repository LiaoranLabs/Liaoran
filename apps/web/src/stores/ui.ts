import { getPreferredLocale, resolveLocale, type Locale } from "@/locales";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type PendingChat = {
  agentId: string;
  agentName: string;
} | null;

export type BoardCardFilterStatus =
  | "all"
  | "draft"
  | "ready"
  | "in_progress"
  | "discussion"
  | "blocked"
  | "done"
  | "drop";

export type BoardCardAssigneeFilter = "all" | "none" | string;

export type BoardCardFilters = {
  search: string;
  status: BoardCardFilterStatus;
  assigneeId: BoardCardAssigneeFilter;
};

export const defaultBoardCardFilters: BoardCardFilters = {
  search: "",
  status: "all",
  assigneeId: "all",
};

type UiState = {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  cardDetailId: string | null;
  openCardDetail: (cardId: string) => void;
  closeCardDetail: () => void;
  showArchived: boolean;
  toggleShowArchived: () => void;
  boardCardFiltersByBoard: Record<string, BoardCardFilters>;
  setBoardCardFilters: (boardId: string, filters: Partial<BoardCardFilters>) => void;
  resetBoardCardFilters: (boardId: string) => void;
  pendingChat: PendingChat;
  openNewChat: (agentId: string, agentName: string) => void;
  closeNewChat: () => void;
  locale: Locale;
  setLocale: (locale: Locale) => void;
  cardReadAtByUser: Record<string, Record<string, string>>;
  markCardRead: (userId: string, cardId: string, readAt?: string) => void;
  getCardReadAt: (userId: string, cardId: string) => string | null;
};

function getInitialLocale(): Locale {
  if (typeof window === "undefined") return resolveLocale();
  return getPreferredLocale(window.navigator.language);
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      sidebarOpen: true,
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      cardDetailId: null,
      openCardDetail: (cardId) => set({ cardDetailId: cardId }),
      closeCardDetail: () => set({ cardDetailId: null }),
      showArchived: false,
      toggleShowArchived: () => set((s) => ({ showArchived: !s.showArchived })),
      boardCardFiltersByBoard: {},
      setBoardCardFilters: (boardId, filters) =>
        set((state) => ({
          boardCardFiltersByBoard: {
            ...state.boardCardFiltersByBoard,
            [boardId]: {
              ...(state.boardCardFiltersByBoard[boardId] ?? defaultBoardCardFilters),
              ...filters,
            },
          },
        })),
      resetBoardCardFilters: (boardId) =>
        set((state) => {
          if (!(boardId in state.boardCardFiltersByBoard)) {
            return state;
          }
          return {
            boardCardFiltersByBoard: {
              ...state.boardCardFiltersByBoard,
              [boardId]: defaultBoardCardFilters,
            },
          };
        }),
      pendingChat: null,
      openNewChat: (agentId, agentName) => set({ pendingChat: { agentId, agentName } }),
      closeNewChat: () => set({ pendingChat: null }),
      locale: getInitialLocale(),
      setLocale: (locale) => set({ locale }),
      cardReadAtByUser: {},
      markCardRead: (userId, cardId, readAt) =>
        set((state) => {
          const currentReadAt = state.cardReadAtByUser[userId]?.[cardId];
          const nextReadAt = readAt ?? new Date().toISOString();
          if (currentReadAt && currentReadAt >= nextReadAt) {
            return state;
          }
          return {
            cardReadAtByUser: {
              ...state.cardReadAtByUser,
              [userId]: {
                ...(state.cardReadAtByUser[userId] ?? {}),
                [cardId]: nextReadAt,
              },
            },
          };
        }),
      getCardReadAt: (userId, cardId) =>
        get().cardReadAtByUser[userId]?.[cardId] ?? null,
    }),
    {
      name: "liaoran-ui",
      partialize: (state) => ({
        locale: state.locale,
        cardReadAtByUser: state.cardReadAtByUser,
        boardCardFiltersByBoard: state.boardCardFiltersByBoard,
      }),
      merge: (persistedState, currentState) => ({
        ...currentState,
        locale:
          typeof persistedState === "object" &&
          persistedState &&
          "locale" in persistedState &&
          typeof persistedState.locale === "string"
            ? resolveLocale(persistedState.locale)
            : currentState.locale,
        cardReadAtByUser:
          typeof persistedState === "object" &&
          persistedState &&
          "cardReadAtByUser" in persistedState &&
          typeof persistedState.cardReadAtByUser === "object" &&
          persistedState.cardReadAtByUser
            ? persistedState.cardReadAtByUser as Record<string, Record<string, string>>
            : currentState.cardReadAtByUser,
        boardCardFiltersByBoard:
          typeof persistedState === "object" &&
          persistedState &&
          "boardCardFiltersByBoard" in persistedState &&
          typeof persistedState.boardCardFiltersByBoard === "object" &&
          persistedState.boardCardFiltersByBoard
            ? Object.fromEntries(
                Object.entries(persistedState.boardCardFiltersByBoard as Record<string, Partial<BoardCardFilters>>).map(
                  ([boardId, filters]) => [
                    boardId,
                    {
                      ...defaultBoardCardFilters,
                      ...filters,
                    },
                  ],
                ),
              )
            : currentState.boardCardFiltersByBoard,
      }),
    },
  ),
);
