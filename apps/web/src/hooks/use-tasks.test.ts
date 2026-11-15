import type { Task } from "@liaoran/shared";
import { describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  useAgents: vi.fn(),
  useProjects: vi.fn(),
  useSections: vi.fn(),
  useAllSections: vi.fn(),
  useTasks: vi.fn(),
}));

vi.mock("@/hooks/use-agents", () => ({
  useAgents: hooks.useAgents,
}));

vi.mock("@liaoran/shared/hooks/use-projects", () => ({
  useProjects: hooks.useProjects,
}));

vi.mock("@liaoran/shared/hooks/use-sections", () => ({
  useSections: hooks.useSections,
  useAllSections: hooks.useAllSections,
}));

vi.mock("@liaoran/shared/hooks/use-tasks", () => ({
  useTask: vi.fn(),
  useTasks: hooks.useTasks,
}));

vi.mock("@/hooks/use-spaces", () => ({
  useCurrentSpace: () => ({ isOrganization: false }),
}));

vi.mock("@/lib/session-context", () => ({
  useProtectedSession: () => ({ user: { id: "user-1" } }),
}));

vi.mock("@/lib/space-session", () => ({
  assertSpaceWritable: vi.fn(),
}));

vi.mock("@/api/client", () => ({
  scopedHeaders: () => ({}),
  api: {
    delete: vi.fn(),
    get: vi.fn(),
    patch: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock("@/lib/local-first", () => ({
  localFirstClient: {},
}));

vi.mock("@/lib/local-mutation", () => ({
  useLocalMutation: vi.fn(),
}));

vi.mock("@/query-client", () => ({
  queryClient: {},
}));

import { useTaskQuery } from "./use-tasks";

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

describe("useTaskQuery", () => {
  it("searches section names when no project is selected", () => {
    hooks.useAgents.mockReturnValue({ data: [] });
    hooks.useTasks.mockReturnValue({
      data: [
        makeTask({ id: "matched", sectionId: "s1" }),
        makeTask({ id: "other", sectionId: "s2" }),
      ],
      isError: false,
      isLoading: false,
    });
    hooks.useProjects.mockReturnValue({ data: [] });
    hooks.useSections.mockReturnValue({ data: [] });
    hooks.useAllSections.mockReturnValue({
      data: [
        { id: "s1", projectId: "p1", title: "Roadmap" },
        { id: "s2", projectId: "p2", title: "Backlog" },
      ],
    });

    const result = useTaskQuery({ projectIds: [], search: "roadmap" });

    expect(result.data?.tasks.map((task) => task.id)).toEqual(["matched"]);
  });
});
