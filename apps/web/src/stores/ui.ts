import { getPreferredLocale, resolveLocale, type Locale } from "@/locales";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ProjectView = "kanban" | "list";

type UiState = {
  sidebarOpen: boolean;
  toggleSidebar: () => void;



  projectViews: Record<string, ProjectView>;
  setProjectView: (projectId: string, view: ProjectView) => void;
  taskDetailId: string | null;
  openTaskDetail: (taskId: string) => void;
  closeTaskDetail: () => void;
  taskListFocusTaskId: string | null;
  requestTaskListFocus: (taskId: string) => void;
  consumeTaskListFocus: (taskId: string) => boolean;


  billingPlansRequested: boolean;
  requestBillingPlans: () => void;
  consumeBillingPlans: () => boolean;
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
      projectViews: {},
      setProjectView: (projectId, view) =>
        set((s) =>
          s.projectViews[projectId] === view
            ? s
            : { projectViews: { ...s.projectViews, [projectId]: view } },
        ),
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
      billingPlansRequested: false,
      requestBillingPlans: () => set({ billingPlansRequested: true }),
      consumeBillingPlans: () => {
        if (!get().billingPlansRequested) return false;
        set({ billingPlansRequested: false });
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
        projectViews: state.projectViews,
      }),
      merge: (persistedState, currentState) => {
        const persisted =
          typeof persistedState === "object" && persistedState
            ? (persistedState as Partial<UiState>)
            : undefined;
        return {
          ...currentState,
          locale:
            typeof persisted?.locale === "string"
              ? resolveLocale(persisted.locale)
              : currentState.locale,
          projectViews:
            persisted?.projectViews &&
            typeof persisted.projectViews === "object"
              ? persisted.projectViews
              : currentState.projectViews,
        };
      },
    },
  ),
);
