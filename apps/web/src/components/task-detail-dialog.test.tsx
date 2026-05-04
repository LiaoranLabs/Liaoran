import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Task } from "@liaoran/shared";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("@/stores/ui", () => ({
  useUiStore: (selector: (s: { openAgentTerminal: () => void }) => unknown) =>
    selector({ openAgentTerminal: () => {} }),
}));

const ackMutate = vi.fn();
vi.mock("@/hooks/use-liaoran", () => ({
  useAckLiaoranReview: () => ({ mutate: ackMutate }),
  useLiaoranRun: () => ({
    data: {
      id: "run-1",
      liaoranSummary: {
        touchedTasks: [{ taskId: "t1", fields: ["status", "projectId"] }],
      },
    },
  }),
}));

// task-detail-dialog imports many other hooks at module load. Mock them
// stub-style so the import succeeds; the regression test only renders
// TaskLiaoranBanner, which uses only the mocks above.
vi.mock("@/hooks/use-tasks", () => ({
  useUpdateTask: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
  useDeleteTask: () => ({ mutate: vi.fn() }),
  useArchiveTask: () => ({ mutate: vi.fn() }),
  useCaptureTask: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-agents", () => ({
  useAgents: () => ({ data: [] }),
  useCreateAgent: () => ({ mutateAsync: vi.fn() }),
  useUpdateAgent: () => ({ mutateAsync: vi.fn() }),
  useDispatchAgent: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/use-comments", () => ({
  useComments: () => ({ data: [] }),
  useCreateComment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteComment: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/use-personas", () => ({
  usePersonas: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-sections", () => ({
  useSections: () => ({ data: [] }),
}));

import { TaskLiaoranBanner } from "./task-detail-dialog";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    title: "Reply to investor",
    status: "next",
    priority: null,
    projectId: null,
    sectionId: null,
    contexts: null,
    labels: [],
    dueDate: null,
    assigneeId: null,
    blockerReason: null,
    blocks: null,
    blockedBy: null,
    energyLevel: null,
    liaoranLastRunId: null,
    liaoranLastTouchedAt: null,
    liaoranReviewedAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

/**
 * Regression suite for TaskLiaoranBanner after the /plan-eng-review DRY
 * refactor. The banner must show when Liaoran touched the task and
 * the user has not reviewed it, hide otherwise. Behavior must match
 * isAwaitingReviewTask exactly.
 */
describe("TaskLiaoranBanner — show/hide", () => {
  it("hides when the task has no Liaoran activity", () => {
    const { container } = render(<TaskLiaoranBanner task={makeTask()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows when Liaoran touched the task and the user has not reviewed it", () => {
    const task = makeTask({
      liaoranLastRunId: "run-1",
      liaoranLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
      liaoranReviewedAt: null,
    });
    render(<TaskLiaoranBanner task={task} />);
    expect(screen.getByText("task.detail.liaoran.viewRun")).toBeInTheDocument();
  });

  it("shows when Liaoran touched the task AFTER the user's last review", () => {
    const task = makeTask({
      liaoranLastRunId: "run-1",
      liaoranLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
      liaoranReviewedAt: new Date("2026-05-04T09:00:00Z"),
    });
    render(<TaskLiaoranBanner task={task} />);
    expect(screen.getByText("task.detail.liaoran.viewRun")).toBeInTheDocument();
  });

  it("hides when the user has already reviewed the latest Liaoran touch", () => {
    const task = makeTask({
      liaoranLastRunId: "run-1",
      liaoranLastTouchedAt: new Date("2026-05-04T08:00:00Z"),
      liaoranReviewedAt: new Date("2026-05-04T09:00:00Z"),
    });
    const { container } = render(<TaskLiaoranBanner task={task} />);
    expect(container).toBeEmptyDOMElement();
  });
});
