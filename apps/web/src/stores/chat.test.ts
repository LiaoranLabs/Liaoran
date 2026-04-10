import { beforeEach, describe, expect, it } from "vitest";

import {
  CHAT_SIDEBAR_DEFAULT_WIDTH,
  CHAT_SIDEBAR_MAX_WIDTH,
  CHAT_SIDEBAR_MIN_WIDTH,
  useChatStore,
  type ChatEntry,
} from "./chat";

const projectId = "project-1";
const agentId = "agent-1";
const agentName = "Helper";

const sampleEntries: ChatEntry[] = [
  { type: "text", role: "user", content: "hello" },
];

beforeEach(() => {
  useChatStore.setState({
    activeChat: null,
    sessions: {},
    sidebarMode: "expanded",
    sidebarWidth: CHAT_SIDEBAR_DEFAULT_WIDTH,
  });
});

describe("chat store", () => {
  it("opens chats in expanded mode without clearing the existing session", () => {
    useChatStore.getState().setEntries(projectId, agentId, sampleEntries);
    useChatStore.getState().collapseSidebar();

    useChatStore.getState().openChat(projectId, agentId, agentName);

    expect(useChatStore.getState().activeChat).toEqual({ projectId, agentId, agentName });
    expect(useChatStore.getState().sidebarMode).toBe("expanded");
    expect(useChatStore.getState().getEntries(projectId, agentId)).toEqual(sampleEntries);
  });

  it("collapses and expands the sidebar without affecting the active chat", () => {
    useChatStore.getState().openChat(projectId, agentId, agentName);

    useChatStore.getState().collapseSidebar();
    expect(useChatStore.getState().sidebarMode).toBe("collapsed");
    expect(useChatStore.getState().activeChat).toEqual({ projectId, agentId, agentName });

    useChatStore.getState().expandSidebar();
    expect(useChatStore.getState().sidebarMode).toBe("expanded");
    expect(useChatStore.getState().activeChat).toEqual({ projectId, agentId, agentName });
  });

  it("clamps sidebar width to the supported range", () => {
    useChatStore.getState().setSidebarWidth(CHAT_SIDEBAR_MIN_WIDTH - 120);
    expect(useChatStore.getState().sidebarWidth).toBe(CHAT_SIDEBAR_MIN_WIDTH);

    useChatStore.getState().setSidebarWidth(CHAT_SIDEBAR_MAX_WIDTH + 120);
    expect(useChatStore.getState().sidebarWidth).toBe(CHAT_SIDEBAR_MAX_WIDTH);

    useChatStore.getState().setSidebarWidth(420);
    expect(useChatStore.getState().sidebarWidth).toBe(420);
  });
});
