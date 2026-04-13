import { describe, expect, it } from "vitest";

import { buildPendingChatCardTitle } from "./new-chat-dialog.helpers";

describe("new chat dialog helpers", () => {
  it("uses the agent name and trimmed first message in the title", () => {
    expect(buildPendingChatCardTitle("pm", "  better markdown view  ")).toBe(
      "Chat with pm: better markdown view",
    );
  });

  it("collapses internal whitespace so multiline messages produce deterministic titles", () => {
    expect(buildPendingChatCardTitle("pm", "first line\n\n   second line")).toBe(
      "Chat with pm: first line second line",
    );
  });

  it("truncates long messages to a stable snippet", () => {
    expect(
      buildPendingChatCardTitle(
        "pm",
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 extra",
      ),
    ).toBe("Chat with pm: abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ01234567…");
  });

  it("falls back to the agent-only title when the first message is blank", () => {
    expect(buildPendingChatCardTitle("pm", "   \n  ")).toBe("Chat with pm");
  });
});
