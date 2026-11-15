import type { Task } from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import { filterTaskQueryTasks } from "./task-query";

function makeTask(overrides: Partial<Task> = {}): Task {
  const now = new Date("2026-05-01T00:00:00.000Z");
  return {
    id: "t1",
    title: "Task",
    status: "next",
    kind: "user",
    description: null,
    priority: null,
    energyLevel: null,
    isFocusedToday: false,
    dueDate: null,
    startDate: null,
    reviewAt: null,
    completedAt: null,
    recurrence: null,
    attachments: null,
    checklist: null,
    projectId: null,
    sectionId: null,
    parentTaskId: null,
    assigneeId: null,
    agentLastRunId: null,
    agentLastTouchedAt: null,
    agentReviewedAt: null,
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNums: null,
    createdAt: now,
    updatedAt: now,
    labels: [],
    ...overrides,
  } as Task;
}

function awaitingReview(overrides: Partial<Task> = {}): Task {
  return makeTask({
    agentLastRunId: "run-1",
    agentLastTouchedAt: new Date("2026-05-04T10:00:00.000Z"),
    agentReviewedAt: null,
    ...overrides,
  });
}

describe("filterTaskQueryTasks", () => {
  it("keeps awaiting-review tasks when the status filter excludes their status", () => {
    const tasks = [
      awaitingReview({ id: "review-done", status: "done" }),
      makeTask({ id: "done", status: "done" }),
      makeTask({ id: "next", status: "next" }),
    ];

    const filtered = filterTaskQueryTasks(
      tasks,
      { statuses: ["next"] },
      { projects: [], sections: [] },
    );

    expect(filtered.map((task) => task.id)).toEqual(["review-done", "next"]);
  });

  it("keeps awaiting-review tasks when the project filter excludes them", () => {
    const tasks = [
      awaitingReview({ id: "review-p1", projectId: "p1", status: "done" }),
      awaitingReview({ id: "review-p2", projectId: "p2", status: "done" }),
      makeTask({ id: "next-p1", projectId: "p1", status: "next" }),
      makeTask({ id: "next-p2", projectId: "p2", status: "next" }),
    ];

    const filtered = filterTaskQueryTasks(
      tasks,
      { projectIds: ["p1"], statuses: ["next"] },
      { projects: [], sections: [] },
    );

    expect(filtered.map((task) => task.id)).toEqual([
      "review-p1",
      "review-p2",
      "next-p1",
    ]);
  });

  it("keeps pending changes under combined filters until they are reviewed", () => {
    const pending = awaitingReview({ id: "review", status: "archived" });
    const reviewed = {
      ...pending,
      agentReviewedAt: pending.agentLastTouchedAt,
    };
    const query = {
      statuses: ["next" as const],
      priorities: ["high" as const],
      projectIds: ["p1"],
      owner: "liaoran" as const,
      energyLevels: ["high" as const],
      contexts: ["@office"],
      labels: ["work"],
      search: "unrelated",
    };
    const context = {
      projects: [],
      sections: [],
      agents: [{ id: "liaoran", botConfig: {} }],
    };

    expect(filterTaskQueryTasks([pending], query, context)).toEqual([pending]);
    expect(filterTaskQueryTasks([reviewed], query, context)).toEqual([]);
  });

  it("defaults to all owners, including agent assignees", () => {
    const tasks = [
      makeTask({ id: "unassigned", assigneeId: null }),
      makeTask({ id: "known-human", assigneeId: "human" }),
      makeTask({ id: "current-bot", assigneeId: "liaoran" }),
      makeTask({ id: "legacy-bot", assigneeId: "legacy-bot" }),
      makeTask({ id: "dangling", assigneeId: "missing-user" }),
    ];
    const agents = [
      { id: "human", botConfig: null },
      { id: "liaoran", botConfig: { persona: "liaoran" } },
      { id: "legacy-bot", botConfig: { persona: "developer" } },
    ];

    const filtered = filterTaskQueryTasks(
      tasks,
      {},
      { projects: [], sections: [], agents },
    );

    expect(filtered.map((task) => task.id)).toEqual([
      "unassigned",
      "known-human",
      "current-bot",
      "legacy-bot",
      "dangling",
    ]);
  });

  it("restricts organization Mine to the actual current member", () => {
    const tasks = [
      makeTask({ id: "mine", assigneeId: "member-a" }),
      makeTask({ id: "other-member", assigneeId: "member-b" }),
      makeTask({ id: "unassigned", assigneeId: null }),
      makeTask({ id: "bot", assigneeId: "liaoran" }),
    ];
    const result = filterTaskQueryTasks(
      tasks,
      { owner: "mine" },
      {
        projects: [],
        sections: [],
        currentUserId: "member-a",
        agents: [{ id: "liaoran", botConfig: { persona: "liaoran" } }],
      },
    );
    expect(result.map((task) => task.id)).toEqual(["mine"]);
  });

  it("keeps current and legacy bot assignees in Liaoran's tasks", () => {
    const tasks = [
      makeTask({ id: "unassigned", assigneeId: null }),
      makeTask({ id: "known-human", assigneeId: "human" }),
      makeTask({ id: "current-bot", assigneeId: "liaoran" }),
      makeTask({ id: "legacy-bot", assigneeId: "legacy-bot" }),
      makeTask({ id: "dangling", assigneeId: "missing-user" }),
    ];
    const agents = [
      { id: "human", botConfig: null },
      { id: "liaoran", botConfig: { persona: "liaoran" } },
      { id: "legacy-bot", botConfig: { persona: "developer" } },
    ];

    const filtered = filterTaskQueryTasks(
      tasks,
      { owner: "liaoran" },
      { projects: [], sections: [], agents },
    );

    expect(filtered.map((task) => task.id)).toEqual([
      "current-bot",
      "legacy-bot",
    ]);
  });

  it("queries an exact organization member or unassigned tasks", () => {
    const tasks = [
      makeTask({ id: "mine", assigneeId: "person-a" }),
      makeTask({ id: "other", assigneeId: "person-b" }),
      makeTask({ id: "unassigned", assigneeId: null }),
      makeTask({ id: "bot", assigneeId: "bot" }),
    ];
    const context = { projects: [], sections: [], currentUserId: "person-a" };
    expect(
      filterTaskQueryTasks(tasks, { owner: "member:person-b" }, context).map(
        (task) => task.id,
      ),
    ).toEqual(["other"]);
    expect(
      filterTaskQueryTasks(tasks, { owner: "unassigned" }, context).map(
        (task) => task.id,
      ),
    ).toEqual(["unassigned"]);
    expect(
      filterTaskQueryTasks(
        tasks,
        { owner: "member:person-b" },
        { projects: [], sections: [] },
      ),
    ).toEqual(tasks);
  });
});
