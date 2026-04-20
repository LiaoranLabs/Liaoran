import { describe, expect, it } from "vitest";

import {
  filterCardsForBoard,
  getBoardCardSearchTexts,
  isCardDragDisabled,
  matchesBoardCardFilters,
} from "./card-item.helpers";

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

  it("builds searchable card text from status, checklist, labels, and assignee", () => {
    expect(
      getBoardCardSearchTexts(
        {
          name: "Ship filter UI",
          description: "Board search follow-up",
          status: "in_progress",
          checklist: JSON.stringify([{ id: "1", text: "Verify label search", done: false }]),
        },
        {
          assigneeName: "Board Bot",
          labelNames: ["frontend", "urgent"],
        },
      ),
    ).toEqual([
      "Ship filter UI",
      "Board search follow-up",
      "in_progress",
      "in progress",
      "Board Bot",
      "Verify label search",
      "frontend",
      "urgent",
    ]);
  });

  it("matches search queries against labels, checklist items, assignee names, and status text", () => {
    const card = {
      name: "Ship filter UI",
      description: null,
      status: "in_progress" as const,
      assigneeId: "agent-1",
      checklist: JSON.stringify([{ id: "1", text: "Verify label search", done: false }]),
    };

    expect(
      matchesBoardCardFilters(
        card,
        { search: "front", status: "all", assigneeId: "all" },
        { labelNames: ["frontend"] },
      ),
    ).toBe(true);
    expect(
      matchesBoardCardFilters(
        card,
        { search: "verify", status: "all", assigneeId: "all" },
        { assigneeName: "Board Bot" },
      ),
    ).toBe(true);
    expect(
      matchesBoardCardFilters(
        card,
        { search: "board bot", status: "all", assigneeId: "all" },
        { assigneeName: "Board Bot" },
      ),
    ).toBe(true);
    expect(
      matchesBoardCardFilters(card, { search: "in progress", status: "all", assigneeId: "all" }),
    ).toBe(true);
  });

  it("supports multi-term search across different searchable fields", () => {
    const card = {
      name: "Topic planner",
      description: "Weekly review",
      status: "ready" as const,
      assigneeId: "agent-1",
      checklist: JSON.stringify([{ id: "1", text: "Confirm roadmap", done: false }]),
    };

    expect(
      matchesBoardCardFilters(
        card,
        { search: "agent topic urgent roadmap", status: "all", assigneeId: "all" },
        {
          assigneeName: "Agent Smith",
          labelNames: ["urgent"],
        },
      ),
    ).toBe(true);

    expect(
      matchesBoardCardFilters(
        card,
        { search: "agent topic missing", status: "all", assigneeId: "all" },
        {
          assigneeName: "Agent Smith",
          labelNames: ["urgent"],
        },
      ),
    ).toBe(false);
  });

  it("filters a card list with per-card search data", () => {
    const cards = [
      {
        id: "1",
        name: "Backend",
        description: null,
        status: "ready" as const,
        assigneeId: "agent-1",
        checklist: null,
      },
      {
        id: "2",
        name: "Frontend",
        description: null,
        status: "done" as const,
        assigneeId: "agent-2",
        checklist: null,
      },
    ];

    expect(
      filterCardsForBoard(cards, { search: "alice", status: "all", assigneeId: "all" }, (card) => ({
        assigneeName: card.id === "1" ? "Alice" : "Bob",
      })),
    ).toEqual([cards[0]]);
  });

  it("supports filtering for cards without an assignee", () => {
    const cards = [
      {
        id: "1",
        name: "Backend",
        description: null,
        status: "ready" as const,
        assigneeId: "agent-1",
        checklist: null,
      },
      {
        id: "2",
        name: "Frontend",
        description: null,
        status: "done" as const,
        assigneeId: null,
        checklist: null,
      },
    ];

    expect(filterCardsForBoard(cards, { search: "", status: "all", assigneeId: "none" })).toEqual([cards[1]]);
  });
});
