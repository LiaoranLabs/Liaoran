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
export type ChatSidebarMode = "expanded" | "collapsed";

export const CHAT_SIDEBAR_MIN_WIDTH = 320;
export const CHAT_SIDEBAR_MAX_WIDTH = 640;
export const CHAT_SIDEBAR_DEFAULT_WIDTH = 384;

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
  /** Whether the currently active chat panel is visible at full width or collapsed */
  sidebarMode: ChatSidebarMode;
  /** User-controlled chat sidebar width in px */
  sidebarWidth: number;

  openChat: (projectId: string, agentId: string, agentName: string) => void;
  closeChat: () => void;
  addEntries: (projectId: string, agentId: string, entries: ChatEntry[]) => void;
  setEntries: (projectId: string, agentId: string, entries: ChatEntry[]) => void;
  getEntries: (projectId: string, agentId: string) => ChatEntry[];
  clearChat: (projectId: string, agentId: string) => void;
  setSidebarMode: (mode: ChatSidebarMode) => void;
  expandSidebar: () => void;
  collapseSidebar: () => void;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
}

function sessionKey(projectId: string, agentId: string) {
  return `${projectId}:${agentId}`;
}

function clampSidebarWidth(width: number) {
  return Math.min(CHAT_SIDEBAR_MAX_WIDTH, Math.max(CHAT_SIDEBAR_MIN_WIDTH, width));
}

export const useChatStore = create<ChatState>((set, get) => ({
  activeChat: null,
  sessions: {},
  sidebarMode: "expanded",
  sidebarWidth: CHAT_SIDEBAR_DEFAULT_WIDTH,

  openChat: (projectId, agentId, agentName) =>
    set({
      activeChat: { projectId, agentId, agentName },
      sidebarMode: "expanded",
    }),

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

  setSidebarMode: (mode) => set({ sidebarMode: mode }),

  expandSidebar: () => set({ sidebarMode: "expanded" }),

  collapseSidebar: () => set({ sidebarMode: "collapsed" }),

  toggleSidebar: () =>
    set((s) => ({
      sidebarMode: s.sidebarMode === "expanded" ? "collapsed" : "expanded",
    })),

  setSidebarWidth: (width) => {
    if (!Number.isFinite(width)) return;
    set({ sidebarWidth: clampSidebarWidth(width) });
  },
}));
