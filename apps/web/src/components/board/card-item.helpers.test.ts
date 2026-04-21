import { describe, expect, it } from "vitest";

import {
  BOARD_AGENT_STATUS_LABEL_KEYS,
  BOARD_DISPLAY_STATE_LABEL_KEYS,
  BOARD_STATUS_LABEL_KEYS,
  filterCardsForBoard,
  getBoardCardAgentStatus,
  getBoardCardDisplayState,
  getBoardCardSearchTexts,
  getBoardCardTypeLabelKey,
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

  it("builds searchable card text from the derived display state, type, checklist, labels, and assignee", () => {
    expect(
      getBoardCardSearchTexts(
        {
          name: "Ship filter UI",
          description: "Board search follow-up",
          kind: "execution",
          status: "in_progress",
          checklist: JSON.stringify([{ id: "1", text: "Verify label search", done: false }]),
        },
        {
          assigneeName: "Board Bot",
          labelNames: ["frontend", "urgent"],
          isAgentRunning: false,
          isAgentPending: false,
        },
      ),
    ).toEqual([
      "Ship filter UI",
      "Board search follow-up",
      "execution",
      "task",
      "in_progress",
      "in progress",
      "needs_review",
      "needs review",
      "Board Bot",
      "Verify label search",
      "frontend",
      "urgent",
    ]);
  });

  it("matches search queries against labels, checklist items, assignee names, member names, and derived display-state text", () => {
    const card = {
      name: "Ship filter UI",
      description: null,
      kind: "execution" as const,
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
      matchesBoardCardFilters(
        card,
        { search: "alice reviewer", status: "all", assigneeId: "all" },
        { memberNames: ["Alice Reviewer"] },
      ),
    ).toBe(true);
    expect(
      matchesBoardCardFilters(card, { search: "needs review", status: "all", assigneeId: "all" }),
    ).toBe(true);
    expect(
      matchesBoardCardFilters(
        card,
        { search: "running", status: "all", assigneeId: "all" },
        { isAgentRunning: true },
      ),
    ).toBe(true);
    expect(
      matchesBoardCardFilters(
        card,
        { search: "queued", status: "all", assigneeId: "all" },
        { isAgentPending: true },
      ),
    ).toBe(true);
    expect(
      matchesBoardCardFilters(card, { search: "task", status: "all", assigneeId: "all" }),
    ).toBe(true);
  });

  it("supports multi-term search across different searchable fields", () => {
    const card = {
      name: "Topic planner",
      description: "Weekly review",
      kind: "chat" as const,
      status: "ready" as const,
      assigneeId: "agent-1",
      checklist: JSON.stringify([{ id: "1", text: "Confirm roadmap", done: false }]),
    };

    expect(
      matchesBoardCardFilters(
        card,
        { search: "agent topic urgent roadmap chat", status: "all", assigneeId: "all" },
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

  it("maps workflow, derived display, and agent execution states to the shared board label keys", () => {
    expect(BOARD_STATUS_LABEL_KEYS).toEqual({
      draft: "board.status.draft",
      ready: "board.status.ready",
      in_progress: "board.status.in_progress",
      discussion: "board.status.discussion",
      blocked: "board.status.blocked",
      done: "board.status.done",
      drop: "board.status.drop",
    });
    expect(BOARD_DISPLAY_STATE_LABEL_KEYS).toEqual({
      not_ready: "board.status.draft",
      ready: "board.status.ready",
      queued: "board.agentQueued",
      running: "agent.running",
      waiting_for_reply: "board.inDiscussion",
      needs_review: "board.displayState.needs_review",
      blocked: "board.status.blocked",
      done: "board.status.done",
    });
    expect(BOARD_AGENT_STATUS_LABEL_KEYS).toEqual({
      queued: "board.agentQueued",
      running: "agent.running",
    });
    expect(getBoardCardDisplayState({ status: "draft" })).toBe("not_ready");
    expect(getBoardCardDisplayState({ status: "ready" })).toBe("ready");
    expect(getBoardCardDisplayState({ status: "ready", isAgentPending: true })).toBe("queued");
    expect(getBoardCardDisplayState({ status: "discussion" })).toBe("waiting_for_reply");
    expect(getBoardCardDisplayState({ status: "in_progress" })).toBe("needs_review");
    expect(getBoardCardDisplayState({ status: "in_progress", isAgentRunning: true })).toBe("running");
    expect(getBoardCardDisplayState({ status: "blocked", isAgentRunning: true })).toBe("running");
    expect(getBoardCardDisplayState({ status: "drop" })).toBe("done");
    expect(getBoardCardDisplayState({ status: "drop", isAgentPending: true })).toBe("queued");
    expect(getBoardCardAgentStatus({ isAgentPending: false, isAgentRunning: false })).toBeNull();
    expect(getBoardCardAgentStatus({ isAgentPending: true, isAgentRunning: false })).toBe("queued");
    expect(getBoardCardAgentStatus({ isAgentPending: false, isAgentRunning: true })).toBe("running");
    expect(getBoardCardAgentStatus({ isAgentPending: true, isAgentRunning: true })).toBe("running");
    expect(getBoardCardTypeLabelKey("chat")).toBe("board.cardKind.chat");
    expect(getBoardCardTypeLabelKey("work")).toBe("board.cardKind.task");
    expect(getBoardCardTypeLabelKey("execution")).toBe("board.cardKind.task");
  });

  it("filters a card list with per-card search data", () => {
    const cards = [
      {
        id: "1",
        name: "Backend",
        description: null,
        kind: "work" as const,
        status: "ready" as const,
        assigneeId: "agent-1",
        checklist: null,
      },
      {
        id: "2",
        name: "Frontend",
        description: null,
        kind: "chat" as const,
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
        kind: "work" as const,
        status: "ready" as const,
        assigneeId: "agent-1",
        checklist: null,
      },
      {
        id: "2",
        name: "Frontend",
        description: null,
        kind: "chat" as const,
        status: "done" as const,
        assigneeId: null,
        checklist: null,
      },
    ];

    expect(filterCardsForBoard(cards, { search: "", status: "all", assigneeId: "none" })).toEqual([cards[1]]);
  });

  it("supports filtering specifically for dropped cards while treating them as closed display state", () => {
    const droppedCard = {
      name: "Abandoned idea",
      description: "No longer needed",
      kind: "work" as const,
      status: "drop" as const,
      assigneeId: "agent-1",
      checklist: null,
    };

    expect(matchesBoardCardFilters(droppedCard, { search: "", status: "drop", assigneeId: "all" })).toBe(true);
    expect(matchesBoardCardFilters(droppedCard, { search: "done", status: "all", assigneeId: "all" })).toBe(true);
  });
});
