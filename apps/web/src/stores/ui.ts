import { getPreferredLocale, resolveLocale, type Locale } from "@/locales";
import { create } from "zustand";
import { persist } from "zustand/middleware";

type UiState = {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  taskDetailId: string | null;
  openTaskDetail: (taskId: string) => void;
  closeTaskDetail: () => void;
  taskListFocusTaskId: string | null;
  requestTaskListFocus: (taskId: string) => void;
  consumeTaskListFocus: (taskId: string) => boolean;
  terminalAgentTaskId: string | null;
  openAgentTerminal: (agentTaskId: string) => void;
  closeAgentTerminal: () => void;
  commandOpen: boolean;
  openCommand: () => void;
  closeCommand: () => void;
  shortcutsOpen: boolean;
  openShortcuts: () => void;
  closeShortcuts: () => void;
  quickAddOpen: boolean;
  openQuickAdd: () => void;
  closeQuickAdd: () => void;
  locale: Locale;
  setLocale: (locale: Locale) => void;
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
      taskDetailId: null,
      openTaskDetail: (taskId) => set({ taskDetailId: taskId }),
      closeTaskDetail: () => set({ taskDetailId: null }),
      taskListFocusTaskId: null,
      requestTaskListFocus: (taskId) =>
        set({ taskListFocusTaskId: taskId }),
      consumeTaskListFocus: (taskId) => {
        if (get().taskListFocusTaskId !== taskId) return false;
        set({ taskListFocusTaskId: null });
        return true;
      },
      terminalAgentTaskId: null,
      openAgentTerminal: (agentTaskId) =>
        set({ terminalAgentTaskId: agentTaskId }),
      closeAgentTerminal: () => set({ terminalAgentTaskId: null }),
      commandOpen: false,
      openCommand: () => set({ commandOpen: true }),
      closeCommand: () => set({ commandOpen: false }),
      shortcutsOpen: false,
      openShortcuts: () => set({ shortcutsOpen: true }),
      closeShortcuts: () => set({ shortcutsOpen: false }),
      quickAddOpen: false,
      openQuickAdd: () => set({ quickAddOpen: true }),
      closeQuickAdd: () => set({ quickAddOpen: false }),
      locale: getInitialLocale(),
      setLocale: (locale) => set({ locale }),
    }),
    {
      name: "liaoran-ui",
      partialize: (state) => ({
        locale: state.locale,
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
      }),
    },
  ),
);
