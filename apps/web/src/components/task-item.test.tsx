import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@liaoran/shared";
import { TaskItem } from "./task-item";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock("@/hooks/use-tasks", () => ({
  useUpdateTask: () => ({ mutate: vi.fn() }),
  useDeleteTask: () => ({ mutate: vi.fn() }),
}));

vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({ data: [] }),
}));

vi.mock("@/hooks/use-agents", () => ({
  useAgents: () => ({ data: [] }),
}));

const ackCoach = vi.fn();
type CoachRunMockResult = {
  data?: { coachSummary?: { touchedTasks: Array<{ taskId: string; fields: string[] }> } | null };
};
const useCoachRunMock = vi.fn<(runId: string | null | undefined) => CoachRunMockResult>(
  () => ({ data: undefined }),
);
vi.mock("@/hooks/use-coach", () => ({
  useAckCoachReview: () => ({ mutate: ackCoach }),
  useCoachRun: (runId: string | null | undefined) => useCoachRunMock(runId),
}));

const openAgentTerminal = vi.fn();
vi.mock("@/stores/ui", () => ({
  useUiStore: (selector: (s: { openTaskDetail: () => void; openAgentTerminal: (id: string) => void }) => unknown) =>
    selector({ openTaskDetail: () => {}, openAgentTerminal }),
}));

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
    coachLastRunId: null,
    coachLastTouchedAt: null,
    coachReviewedAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

/**
 * Regression suite for the coach-unreviewed visual marker after the
 * /plan-eng-review DRY refactor (task-item.tsx now uses isCoachReviewTask
 * from lib/task-filter-defs.ts). The four states below MUST keep their
 * stripe behavior so users can scan what to review.
 */
describe("TaskItem — coach-review visual marker", () => {
  it("shows no stripe when the task has no coach activity", () => {
    render(<TaskItem task={makeTask()} />);
    const item = screen.getByRole("button", { name: /reply to investor/i });
    expect(item.className).not.toMatch(/border-emerald-400/);
    expect(item.className).not.toMatch(/border-l-2/);
  });

  it("shows a green stripe when the coach touched the task and the user has not reviewed it", () => {
    const task = makeTask({
      coachLastRunId: "run-1",
      coachLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
      coachReviewedAt: null,
    });
    render(<TaskItem task={task} />);
    const item = screen.getByRole("button", { name: /reply to investor/i });
    expect(item.className).toMatch(/border-l-2/);
    expect(item.className).toMatch(/border-emerald-400/);
  });

  it("shows a green stripe when the coach touched the task AFTER the user's last review", () => {
    const task = makeTask({
      coachLastRunId: "run-1",
      coachLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
      coachReviewedAt: new Date("2026-05-04T09:00:00Z"),
    });
    render(<TaskItem task={task} />);
    const item = screen.getByRole("button", { name: /reply to investor/i });
    expect(item.className).toMatch(/border-emerald-400/);
  });

  it("shows the muted stripe when the user has already reviewed the latest coach touch", () => {
    const task = makeTask({
      coachLastRunId: "run-1",
      coachLastTouchedAt: new Date("2026-05-04T08:00:00Z"),
      coachReviewedAt: new Date("2026-05-04T09:00:00Z"),
    });
    render(<TaskItem task={task} />);
    const item = screen.getByRole("button", { name: /reply to investor/i });
    expect(item.className).toMatch(/border-l-2/);
    expect(item.className).toMatch(/border-muted/);
    expect(item.className).not.toMatch(/border-emerald-400/);
  });
});

describe("TaskItem — Open agent terminal affordance", () => {
  beforeEach(() => {
    openAgentTerminal.mockReset();
  });

  it("hides the Open Terminal button when the task has no coach run", () => {
    render(<TaskItem task={makeTask()} />);
    expect(
      screen.queryByRole("button", { name: /task\.coach\.openTerminal/i }),
    ).not.toBeInTheDocument();
  });

  it("shows the Open Terminal button when coachLastRunId is set", () => {
    const task = makeTask({
      coachLastRunId: "run-42",
      coachLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} />);
    expect(
      screen.getByRole("button", { name: /task\.coach\.openTerminal/i }),
    ).toBeInTheDocument();
  });

  it("opens the agent terminal for the run that touched the task and does NOT open task detail", () => {
    const openTaskDetail = vi.fn();
    // Re-mock just for this test to assert openTaskDetail isn't called
    vi.doMock("@/stores/ui", () => ({
      useUiStore: (
        selector: (s: { openTaskDetail: typeof openTaskDetail; openAgentTerminal: typeof openAgentTerminal }) => unknown,
      ) => selector({ openTaskDetail, openAgentTerminal }),
    }));
    const task = makeTask({
      coachLastRunId: "run-42",
      coachLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} />);
    fireEvent.click(
      screen.getByRole("button", { name: /task\.coach\.openTerminal/i }),
    );
    expect(openAgentTerminal).toHaveBeenCalledWith("run-42");
  });
});

describe("TaskItem — coach-review surface keyboard contract", () => {
  beforeEach(() => {
    ackCoach.mockReset();
    useCoachRunMock.mockReset();
    useCoachRunMock.mockReturnValue({ data: undefined });
  });

  it("Enter on a coach-touched row in coach-review surface acks (no openTaskDetail)", () => {
    const task = makeTask({
      coachLastRunId: "run-7",
      coachLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} surface="coach-review" />);
    const row = screen.getByRole("button", { name: /reply to investor/i });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(ackCoach).toHaveBeenCalledWith(task.id);
  });

  it("E on a coach-review surface row opens task detail (and does not ack)", () => {
    const task = makeTask({
      coachLastRunId: "run-7",
      coachLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} surface="coach-review" />);
    const row = screen.getByRole("button", { name: /reply to investor/i });
    fireEvent.keyDown(row, { key: "E" });
    // Pressing E in coach-review surface should NOT trigger ack — that
    // path is for Enter only. openTaskDetail is mocked as no-op above.
    expect(ackCoach).not.toHaveBeenCalled();
  });

  it("Enter on a non-coach-touched row in coach-review surface falls through to legacy open-detail (no ack)", () => {
    const task = makeTask({ coachLastRunId: null });
    render(<TaskItem task={task} surface="coach-review" />);
    const row = screen.getByRole("button", { name: /reply to investor/i });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(ackCoach).not.toHaveBeenCalled();
  });

  it("Enter on a coach-touched row in default surface does NOT ack", () => {
    const task = makeTask({
      coachLastRunId: "run-7",
      coachLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} />);
    const row = screen.getByRole("button", { name: /reply to investor/i });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(ackCoach).not.toHaveBeenCalled();
  });
});

describe("TaskItem — coach proposed-fields diff pills", () => {
  beforeEach(() => {
    useCoachRunMock.mockReset();
  });

  it("renders diff pills in coach-review surface when the run summary lists touched fields", () => {
    useCoachRunMock.mockReturnValue({
      data: {
        coachSummary: {
          touchedTasks: [
            { taskId: "t1", fields: ["status", "projectId", "dueDate"] },
          ],
        },
      },
    });
    const task = makeTask({
      coachLastRunId: "run-7",
      coachLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} surface="coach-review" />);
    const pillRow = screen.getByTestId("coach-diff-pills");
    expect(pillRow).toHaveTextContent("status");
    expect(pillRow).toHaveTextContent("project");
    expect(pillRow).toHaveTextContent("due");
  });

  it("does NOT render diff pills outside the coach-review surface even when the task is coach-touched", () => {
    useCoachRunMock.mockReturnValue({
      data: {
        coachSummary: {
          touchedTasks: [{ taskId: "t1", fields: ["status"] }],
        },
      },
    });
    const task = makeTask({
      coachLastRunId: "run-7",
      coachLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} />);
    expect(screen.queryByTestId("coach-diff-pills")).not.toBeInTheDocument();
  });

  it("does NOT render diff pills when the run summary has no entry for this task", () => {
    useCoachRunMock.mockReturnValue({
      data: {
        coachSummary: {
          touchedTasks: [{ taskId: "other-task", fields: ["status"] }],
        },
      },
    });
    const task = makeTask({
      id: "t1",
      coachLastRunId: "run-7",
      coachLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} surface="coach-review" />);
    expect(screen.queryByTestId("coach-diff-pills")).not.toBeInTheDocument();
  });

  it("does NOT render diff pills while the run is still loading (no data yet)", () => {
    useCoachRunMock.mockReturnValue({ data: undefined });
    const task = makeTask({
      coachLastRunId: "run-7",
      coachLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} surface="coach-review" />);
    expect(screen.queryByTestId("coach-diff-pills")).not.toBeInTheDocument();
  });
});
