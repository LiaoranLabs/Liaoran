import { create } from "zustand";
import type { AgentStepLog } from "@/hooks/use-agents";

interface AgentLogState {
  /** taskId → live log entries */
  logs: Record<string, AgentStepLog[]>;
  /** Currently open terminal taskId */
  terminalTaskId: string | null;
  /** Card IDs that have an agent task queued (pending) */
  pendingCardIds: Set<string>;
  /** Card IDs that have an agent actively running */
  runningCardIds: Set<string>;

  addLog: (taskId: string, entry: AgentStepLog) => void;
  openTerminal: (taskId: string) => void;
  closeTerminal: () => void;
  clearLogs: (taskId: string) => void;
  markCardPending: (cardId: string) => void;
  markCardRunning: (cardId: string) => void;
  markCardStopped: (cardId: string) => void;
}

export const useAgentLogStore = create<AgentLogState>((set) => ({
  logs: {},
  terminalTaskId: null,
  pendingCardIds: new Set(),
  runningCardIds: new Set(),

  addLog: (taskId, entry) =>
    set((s) => ({
      logs: {
        ...s.logs,
        [taskId]: [...(s.logs[taskId] ?? []), entry],
      },
    })),

  openTerminal: (taskId) => set({ terminalTaskId: taskId }),
  closeTerminal: () => set({ terminalTaskId: null }),
  clearLogs: (taskId) =>
    set((s) => {
      const { [taskId]: _, ...rest } = s.logs;
      return { logs: rest };
    }),
  markCardPending: (cardId) =>
    set((s) => {
      const next = new Set(s.pendingCardIds);
      next.add(cardId);
      return { pendingCardIds: next };
    }),
  markCardRunning: (cardId) =>
    set((s) => {
      const nextPending = new Set(s.pendingCardIds);
      nextPending.delete(cardId);
      const nextRunning = new Set(s.runningCardIds);
      nextRunning.add(cardId);
      return { pendingCardIds: nextPending, runningCardIds: nextRunning };
    }),
  markCardStopped: (cardId) =>
    set((s) => {
      const nextPending = new Set(s.pendingCardIds);
      nextPending.delete(cardId);
      const nextRunning = new Set(s.runningCardIds);
      nextRunning.delete(cardId);
      return { pendingCardIds: nextPending, runningCardIds: nextRunning };
    }),
}));
