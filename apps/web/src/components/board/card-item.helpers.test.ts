import { describe, expect, it } from "vitest";

import { isCardDragDisabled } from "./card-item.helpers";

describe("card item helpers", () => {
  it("disables dragging for chat cards so they stay in the chat list", () => {
    expect(isCardDragDisabled({ kind: "chat", status: "discussion" })).toBe(true);
    expect(isCardDragDisabled({ kind: "chat", status: "done" })).toBe(true);
  });

  it("keeps in-progress work cards locked while allowing other work cards to drag", () => {
    expect(isCardDragDisabled({ kind: "work", status: "in_progress" })).toBe(true);
    expect(isCardDragDisabled({ kind: "work", status: "ready" })).toBe(false);
    expect(isCardDragDisabled({ kind: "execution", status: "draft" })).toBe(false);
  });
});
