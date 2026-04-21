import { describe, expect, it } from "vitest";

import { buildHydratedAgentStatus, getInvalidationKeysForWsType } from "./use-ws.helpers";

describe("getInvalidationKeysForWsType", () => {
  it("invalidates project-agents for project updates so sidebar agent lists refresh", () => {
    expect(getInvalidationKeysForWsType("project.updated")).toEqual(["projects", "project-agents"]);
  });

  it("returns an empty list for unknown events", () => {
    expect(getInvalidationKeysForWsType("unknown.event")).toEqual([]);
  });
});

describe("buildHydratedAgentStatus", () => {
  it("keeps only active tasks for cards visible on the current board", () => {
    const hydrated = buildHydratedAgentStatus(
      [
        {
          id: "task-pending-visible",
          agentId: "agent-1",
          cardId: "card-visible-pending",
          kind: "card",
          status: "pending",
          summary: null,
          error: null,
          startedAt: null,
          completedAt: null,
          totalInputTokens: null,
          totalOutputTokens: null,
          totalCacheReadTokens: null,
          totalCost: null,
          turnCount: null,
          resumeFromTaskId: null,
          modelId: null,
          contextWindow: null,
          cardName: null,
          createdAt: "2026-04-21T01:00:00.000Z",
        },
        {
          id: "task-running-visible",
          agentId: "agent-2",
          cardId: "card-visible-running",
          kind: "card",
          status: "running",
          summary: null,
          error: null,
          startedAt: "2026-04-21T01:01:00.000Z",
          completedAt: null,
          totalInputTokens: null,
          totalOutputTokens: null,
          totalCacheReadTokens: null,
          totalCost: null,
          turnCount: null,
          resumeFromTaskId: null,
          modelId: null,
          contextWindow: null,
          cardName: null,
          createdAt: "2026-04-21T01:01:00.000Z",
        },
        {
          id: "task-running-hidden",
          agentId: "agent-3",
          cardId: "card-hidden-running",
          kind: "card",
          status: "running",
          summary: null,
          error: null,
          startedAt: "2026-04-21T01:02:00.000Z",
          completedAt: null,
          totalInputTokens: null,
          totalOutputTokens: null,
          totalCacheReadTokens: null,
          totalCost: null,
          turnCount: null,
          resumeFromTaskId: null,
          modelId: null,
          contextWindow: null,
          cardName: null,
          createdAt: "2026-04-21T01:02:00.000Z",
        },
        {
          id: "task-completed-visible",
          agentId: "agent-4",
          cardId: "card-visible-completed",
          kind: "card",
          status: "completed",
          summary: null,
          error: null,
          startedAt: "2026-04-21T01:03:00.000Z",
          completedAt: "2026-04-21T01:04:00.000Z",
          totalInputTokens: null,
          totalOutputTokens: null,
          totalCacheReadTokens: null,
          totalCost: null,
          turnCount: null,
          resumeFromTaskId: null,
          modelId: null,
          contextWindow: null,
          cardName: null,
          createdAt: "2026-04-21T01:03:00.000Z",
        },
      ],
      ["card-visible-pending", "card-visible-running", "card-visible-completed"],
    );

    expect([...hydrated.pendingCardIds]).toEqual(["card-visible-pending"]);
    expect([...hydrated.runningCardIds]).toEqual(["card-visible-running"]);
    expect(hydrated.runningTasks).toEqual([
      { cardId: "card-visible-running", taskId: "task-running-visible", agentId: "agent-2" },
    ]);
  });

  it("prefers the latest running task and suppresses pending when a card is already running", () => {
    const hydrated = buildHydratedAgentStatus(
      [
        {
          id: "task-pending-old",
          agentId: "agent-1",
          cardId: "card-1",
          kind: "card",
          status: "pending",
          summary: null,
          error: null,
          startedAt: null,
          completedAt: null,
          totalInputTokens: null,
          totalOutputTokens: null,
          totalCacheReadTokens: null,
          totalCost: null,
          turnCount: null,
          resumeFromTaskId: null,
          modelId: null,
          contextWindow: null,
          cardName: null,
          createdAt: "2026-04-21T01:00:00.000Z",
        },
        {
          id: "task-running-old",
          agentId: "agent-2",
          cardId: "card-1",
          kind: "card",
          status: "running",
          summary: null,
          error: null,
          startedAt: "2026-04-21T01:00:30.000Z",
          completedAt: null,
          totalInputTokens: null,
          totalOutputTokens: null,
          totalCacheReadTokens: null,
          totalCost: null,
          turnCount: null,
          resumeFromTaskId: null,
          modelId: null,
          contextWindow: null,
          cardName: null,
          createdAt: "2026-04-21T01:00:30.000Z",
        },
        {
          id: "task-running-new",
          agentId: "agent-3",
          cardId: "card-1",
          kind: "card",
          status: "running",
          summary: null,
          error: null,
          startedAt: "2026-04-21T01:01:00.000Z",
          completedAt: null,
          totalInputTokens: null,
          totalOutputTokens: null,
          totalCacheReadTokens: null,
          totalCost: null,
          turnCount: null,
          resumeFromTaskId: null,
          modelId: null,
          contextWindow: null,
          cardName: null,
          createdAt: "2026-04-21T01:01:00.000Z",
        },
      ],
      ["card-1"],
    );

    expect(hydrated.pendingCardIds.size).toBe(0);
    expect([...hydrated.runningCardIds]).toEqual(["card-1"]);
    expect(hydrated.runningTasks).toEqual([{ cardId: "card-1", taskId: "task-running-new", agentId: "agent-3" }]);
  });
});
