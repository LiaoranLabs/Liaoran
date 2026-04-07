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
  /** Card IDs where the agent failed, with error and agentId */
  failedCards: Map<string, { error: string; agentId: string }>;

  addLog: (taskId: string, entry: AgentStepLog) => void;
  openTerminal: (taskId: string) => void;
  closeTerminal: () => void;
  clearLogs: (taskId: string) => void;
  markCardPending: (cardId: string) => void;
  markCardRunning: (cardId: string) => void;
  markCardStopped: (cardId: string) => void;
  markCardFailed: (cardId: string, error: string, agentId: string) => void;
  clearCardFailed: (cardId: string) => void;
  resetAgentStatus: () => void;
}

export const useAgentLogStore = create<AgentLogState>((set) => ({
  logs: {},
  terminalTaskId: null,
  pendingCardIds: new Set(),
  runningCardIds: new Set(),
  failedCards: new Map(),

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
      const nextFailed = new Map(s.failedCards);
      nextFailed.delete(cardId);
      return { pendingCardIds: nextPending, runningCardIds: nextRunning, failedCards: nextFailed };
    }),
  markCardStopped: (cardId) =>
    set((s) => {
      const nextPending = new Set(s.pendingCardIds);
      nextPending.delete(cardId);
      const nextRunning = new Set(s.runningCardIds);
      nextRunning.delete(cardId);
      return { pendingCardIds: nextPending, runningCardIds: nextRunning };
    }),
  markCardFailed: (cardId, error, agentId) =>
    set((s) => {
      const nextPending = new Set(s.pendingCardIds);
      nextPending.delete(cardId);
      const nextRunning = new Set(s.runningCardIds);
      nextRunning.delete(cardId);
      const nextFailed = new Map(s.failedCards);
      nextFailed.set(cardId, { error, agentId });
      return { pendingCardIds: nextPending, runningCardIds: nextRunning, failedCards: nextFailed };
    }),
  clearCardFailed: (cardId) =>
    set((s) => {
      const nextFailed = new Map(s.failedCards);
      nextFailed.delete(cardId);
      return { failedCards: nextFailed };
    }),
  resetAgentStatus: () =>
    set({ pendingCardIds: new Set(), runningCardIds: new Set(), failedCards: new Map() }),
}));
