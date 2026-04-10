import { describe, expect, it } from "vitest";

import {
  CHAT_SIDEBAR_COLLAPSED_WIDTH,
  getChatSidebarDisplayWidth,
  getResizedChatSidebarWidth,
} from "./chat-sidebar.helpers";
import {
  CHAT_SIDEBAR_MAX_WIDTH,
  CHAT_SIDEBAR_MIN_WIDTH,
} from "@/stores/chat";

describe("chat sidebar helpers", () => {
  it("uses the stored width when expanded and a compact rail when collapsed", () => {
    expect(getChatSidebarDisplayWidth("expanded", 420)).toBe(420);
    expect(getChatSidebarDisplayWidth("collapsed", 420)).toBe(CHAT_SIDEBAR_COLLAPSED_WIDTH);
  });

  it("clamps resized widths within the supported range", () => {
    expect(getResizedChatSidebarWidth(384, -200)).toBe(584);
    expect(getResizedChatSidebarWidth(384, 200)).toBe(CHAT_SIDEBAR_MIN_WIDTH);
    expect(getResizedChatSidebarWidth(CHAT_SIDEBAR_MAX_WIDTH, -200)).toBe(CHAT_SIDEBAR_MAX_WIDTH);
  });
});
