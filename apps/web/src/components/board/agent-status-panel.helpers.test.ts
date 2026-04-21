import { describe, expect, it } from "vitest";

import { getAgentRowState } from "./agent-status-panel.helpers";

describe("agent status panel helpers", () => {
  it("keeps the chat action visible even when the agent has no active cards or board context", () => {
    expect(
      getAgentRowState({
        currentBoardId: undefined,
        boards: [],
        assignedCards: [],
      }),
    ).toMatchObject({
      activeCards: [],
      hasWork: false,
      isWorking: false,
      chat: {
        visible: true,
        boardId: null,
        disabled: true,
        shouldNavigateToBoard: false,
      },
    });
  });

  it("prefers the current board context for chat actions", () => {
    expect(
      getAgentRowState({
        currentBoardId: "board-current",
        boards: [{ id: "board-fallback" }],
        assignedCards: [
          { id: "card-1", name: "Working card", status: "in_progress", listId: "list-1" },
          { id: "card-2", name: "Done card", status: "done", listId: "list-1" },
          { id: "card-3", name: "Dropped card", status: "drop", listId: "list-1" },
        ],
      }),
    ).toMatchObject({
      activeCards: [{ id: "card-1", name: "Working card", status: "in_progress", listId: "list-1" }],
      hasWork: true,
      isWorking: true,
      chat: {
        visible: true,
        boardId: "board-current",
        disabled: false,
        shouldNavigateToBoard: false,
      },
    });
  });

  it("falls back to the first project board when opened outside a board", () => {
    expect(
      getAgentRowState({
        currentBoardId: undefined,
        boards: [{ id: "board-fallback" }, { id: "board-second" }],
        assignedCards: [
          { id: "card-1", name: "Ready card", status: "ready", listId: "list-1" },
        ],
      }),
    ).toMatchObject({
      activeCards: [{ id: "card-1", name: "Ready card", status: "ready", listId: "list-1" }],
      hasWork: true,
      isWorking: false,
      chat: {
        visible: true,
        boardId: "board-fallback",
        disabled: false,
        shouldNavigateToBoard: true,
      },
    });
  });

  it("treats dropped cards as closed work just like done cards", () => {
    expect(
      getAgentRowState({
        currentBoardId: "board-current",
        boards: [{ id: "board-current" }],
        assignedCards: [
          { id: "card-drop", name: "Dropped card", status: "drop", listId: "list-1" },
        ],
      }),
    ).toMatchObject({
      activeCards: [],
      hasWork: false,
      isWorking: false,
    });
  });
});
