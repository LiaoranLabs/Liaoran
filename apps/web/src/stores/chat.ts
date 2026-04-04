import { create } from "zustand";

export interface TextMessage {
  type: "text";
  role: "user" | "assistant";
  content: string;
}

interface ToolCallMessage {
  type: "tool_call";
  toolName: string;
  args: Record<string, unknown>;
}

interface ToolResultMessage {
  type: "tool_result";
  toolName: string;
  result: string;
}

export type ChatEntry = TextMessage | ToolCallMessage | ToolResultMessage;

interface ChatSession {
  projectId: string;
  agentId: string;
  agentName: string;
  entries: ChatEntry[];
}

interface ChatState {
  /** Currently open chat — null means closed */
  activeChat: { projectId: string; agentId: string; agentName: string } | null;
  /** Persisted chat sessions keyed by `${projectId}:${agentId}` */
  sessions: Record<string, ChatSession>;

  openChat: (projectId: string, agentId: string, agentName: string) => void;
  closeChat: () => void;
  addEntries: (projectId: string, agentId: string, entries: ChatEntry[]) => void;
  setEntries: (projectId: string, agentId: string, entries: ChatEntry[]) => void;
  getEntries: (projectId: string, agentId: string) => ChatEntry[];
  clearChat: (projectId: string, agentId: string) => void;
}

function sessionKey(projectId: string, agentId: string) {
  return `${projectId}:${agentId}`;
}

export const useChatStore = create<ChatState>((set, get) => ({
  activeChat: null,
  sessions: {},

  openChat: (projectId, agentId, agentName) =>
    set({ activeChat: { projectId, agentId, agentName } }),

  closeChat: () => set({ activeChat: null }),

  addEntries: (projectId, agentId, newEntries) =>
    set((s) => {
      const key = sessionKey(projectId, agentId);
      const session = s.sessions[key];
      return {
        sessions: {
          ...s.sessions,
          [key]: {
            projectId,
            agentId,
            agentName: session?.agentName ?? "",
            entries: [...(session?.entries ?? []), ...newEntries],
          },
        },
      };
    }),

  setEntries: (projectId, agentId, entries) =>
    set((s) => {
      const key = sessionKey(projectId, agentId);
      const session = s.sessions[key];
      return {
        sessions: {
          ...s.sessions,
          [key]: {
            projectId,
            agentId,
            agentName: session?.agentName ?? "",
            entries,
          },
        },
      };
    }),

  getEntries: (projectId, agentId) => {
    const key = sessionKey(projectId, agentId);
    return get().sessions[key]?.entries ?? [];
  },

  clearChat: (projectId, agentId) =>
    set((s) => {
      const key = sessionKey(projectId, agentId);
      const { [key]: _, ...rest } = s.sessions;
      return { sessions: rest };
    }),
}));
