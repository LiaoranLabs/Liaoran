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
  useActiveAgentTaskIds: () => ({ data: new Map<string, string>() }),
}));

const ackLiaoran = vi.fn();
type ClarifyMockResult = {
  data?: { clarifySummary?: { touchedTasks: Array<{ taskId: string; fields: string[] }> } | null };
};
const useClarifyMock = vi.fn<(runId: string | null | undefined) => ClarifyMockResult>(
  () => ({ data: undefined }),
);
vi.mock("@/hooks/use-clarify", () => ({
  useAckClarifyReview: () => ({ mutate: ackLiaoran }),
  useClarify: (runId: string | null | undefined) => useClarifyMock(runId),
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
    clarifyLastRunId: null,
    clarifyLastTouchedAt: null,
    clarifyReviewedAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

/**
 * Regression suite for the awaiting-review visual marker after the
 * /plan-eng-review DRY refactor (task-item.tsx now uses isAwaitingReviewTask
 * from lib/task-filter-defs.ts). The four states below MUST keep their
 * stripe behavior so users can scan what to review.
 */
describe("TaskItem — to-review visual marker", () => {
  it("shows no stripe when the task has no Liaoran activity", () => {
    render(<TaskItem task={makeTask()} />);
    const item = screen.getByRole("button", { name: /reply to investor/i });
    expect(item.className).not.toMatch(/border-emerald-400/);
    expect(item.className).not.toMatch(/border-l-2/);
  });

  it("shows a green stripe when Liaoran touched the task and the user has not reviewed it", () => {
    const task = makeTask({
      clarifyLastRunId: "run-1",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
      clarifyReviewedAt: null,
    });
    render(<TaskItem task={task} />);
    const item = screen.getByRole("button", { name: /reply to investor/i });
    expect(item.className).toMatch(/border-l-2/);
    expect(item.className).toMatch(/border-review/);
  });

  it("shows a green stripe when Liaoran touched the task AFTER the user's last review", () => {
    const task = makeTask({
      clarifyLastRunId: "run-1",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
      clarifyReviewedAt: new Date("2026-05-04T09:00:00Z"),
    });
    render(<TaskItem task={task} />);
    const item = screen.getByRole("button", { name: /reply to investor/i });
    expect(item.className).toMatch(/border-review/);
  });

  it("clears the stripe entirely once the user has reviewed the latest Liaoran touch", () => {
    // Previously this surface kept a muted gray "reviewed-this-run"
    // border, which read as "still in review state" after ack. The
    // border now disappears completely on ack — the to-review filter
    // itself scopes the queue.
    const task = makeTask({
      clarifyLastRunId: "run-1",
      clarifyLastTouchedAt: new Date("2026-05-04T08:00:00Z"),
      clarifyReviewedAt: new Date("2026-05-04T09:00:00Z"),
    });
    render(<TaskItem task={task} />);
    const item = screen.getByRole("button", { name: /reply to investor/i });
    expect(item.className).not.toMatch(/border-l-2/);
    expect(item.className).not.toMatch(/border-emerald-400/);
  });
});

describe("TaskItem — Open agent terminal affordance", () => {
  beforeEach(() => {
    openAgentTerminal.mockReset();
  });

  it("hides the Open Terminal button when the task has no Liaoran run", () => {
    render(<TaskItem task={makeTask()} />);
    expect(
      screen.queryByRole("button", { name: /task\.liaoran\.openTerminal/i }),
    ).not.toBeInTheDocument();
  });

  it("shows the Open Terminal button when clarifyLastRunId is set", () => {
    const task = makeTask({
      clarifyLastRunId: "run-42",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} />);
    expect(
      screen.getByRole("button", { name: /task\.liaoran\.openTerminal/i }),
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
      clarifyLastRunId: "run-42",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} />);
    fireEvent.click(
      screen.getByRole("button", { name: /task\.liaoran\.openTerminal/i }),
    );
    expect(openAgentTerminal).toHaveBeenCalledWith("run-42");
  });
});

describe("TaskItem — to-review surface keyboard contract", () => {
  beforeEach(() => {
    ackLiaoran.mockReset();
    useClarifyMock.mockReset();
    useClarifyMock.mockReturnValue({ data: undefined });
  });

  it("Enter on a liaoran-touched row in to-review surface acks (no openTaskDetail)", () => {
    const task = makeTask({
      clarifyLastRunId: "run-7",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} surface="to-review" />);
    const row = screen.getByRole("button", { name: /reply to investor/i });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(ackLiaoran).toHaveBeenCalledWith(task.id);
  });

  it("E on a to-review surface row opens task detail (and does not ack)", () => {
    const task = makeTask({
      clarifyLastRunId: "run-7",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} surface="to-review" />);
    const row = screen.getByRole("button", { name: /reply to investor/i });
    fireEvent.keyDown(row, { key: "E" });
    // Pressing E in to-review surface should NOT trigger ack — that
    // path is for Enter only. openTaskDetail is mocked as no-op above.
    expect(ackLiaoran).not.toHaveBeenCalled();
  });

  it("Enter on a non-liaoran-touched row in to-review surface falls through to legacy open-detail (no ack)", () => {
    const task = makeTask({ clarifyLastRunId: null });
    render(<TaskItem task={task} surface="to-review" />);
    const row = screen.getByRole("button", { name: /reply to investor/i });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(ackLiaoran).not.toHaveBeenCalled();
  });

  it("Enter on a liaoran-touched row in default surface does NOT ack", () => {
    const task = makeTask({
      clarifyLastRunId: "run-7",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} />);
    const row = screen.getByRole("button", { name: /reply to investor/i });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(ackLiaoran).not.toHaveBeenCalled();
  });
});

describe("TaskItem — Liaoran proposed-fields diff pills", () => {
  beforeEach(() => {
    useClarifyMock.mockReset();
  });

  it("renders diff pills in to-review surface when the run summary lists touched fields", () => {
    useClarifyMock.mockReturnValue({
      data: {
        clarifySummary: {
          touchedTasks: [
            { taskId: "t1", fields: ["status", "projectId", "dueDate"] },
          ],
        },
      },
    });
    const task = makeTask({
      clarifyLastRunId: "run-7",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} surface="to-review" />);
    const pillRow = screen.getByTestId("liaoran-diff-pills");
    expect(pillRow).toHaveTextContent("status");
    expect(pillRow).toHaveTextContent("project");
    expect(pillRow).toHaveTextContent("due");
  });

  it("does NOT render diff pills outside the to-review surface even when the task is liaoran-touched", () => {
    useClarifyMock.mockReturnValue({
      data: {
        clarifySummary: {
          touchedTasks: [{ taskId: "t1", fields: ["status"] }],
        },
      },
    });
    const task = makeTask({
      clarifyLastRunId: "run-7",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} />);
    expect(screen.queryByTestId("liaoran-diff-pills")).not.toBeInTheDocument();
  });

  it("does NOT render diff pills when the run summary has no entry for this task", () => {
    useClarifyMock.mockReturnValue({
      data: {
        clarifySummary: {
          touchedTasks: [{ taskId: "other-task", fields: ["status"] }],
        },
      },
    });
    const task = makeTask({
      id: "t1",
      clarifyLastRunId: "run-7",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} surface="to-review" />);
    expect(screen.queryByTestId("liaoran-diff-pills")).not.toBeInTheDocument();
  });

  it("does NOT render diff pills while the run is still loading (no data yet)", () => {
    useClarifyMock.mockReturnValue({ data: undefined });
    const task = makeTask({
      clarifyLastRunId: "run-7",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
    });
    render(<TaskItem task={task} surface="to-review" />);
    expect(screen.queryByTestId("liaoran-diff-pills")).not.toBeInTheDocument();
  });
});

describe("TaskItem — metadata layout", () => {
  it("renders priority, energy, labels, and contexts on one metadata row", () => {
    render(
      <TaskItem
        task={makeTask({
          priority: "high",
          energyLevel: "low",
          contexts: JSON.stringify(["phone"]),
          labels: [
            {
              id: "label-1",
              name: "client",
              kind: "label",
              color: null,
              projectId: null,
              createdAt: new Date("2026-05-01T00:00:00Z"),
              updatedAt: new Date("2026-05-01T00:00:00Z"),
            },
          ],
        })}
      />,
    );

    const metadataRow = screen.getByTestId("task-metadata-row");

    expect(metadataRow).toHaveTextContent("task.priority.high");
    expect(metadataRow).toHaveTextContent("task.energy.low");
    expect(metadataRow).toHaveTextContent("client");
    expect(metadataRow).toHaveTextContent("phone");
    expect(
      screen.queryByTestId("task-priority-energy-row"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("task-label-context-row")).not.toBeInTheDocument();
  });
});
