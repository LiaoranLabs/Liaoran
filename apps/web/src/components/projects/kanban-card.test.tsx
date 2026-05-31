import type { Task } from "@liaoran/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanCard } from "./kanban-card";

const mockState = vi.hoisted(() => ({
  labels: [] as Array<{ name: string; color: string | null }>,
  openTaskDetail: vi.fn(),
  sortableInput: undefined as unknown,
  sortableHandleRef: vi.fn(),
  updateTask: vi.fn(),
}));

vi.mock("@dnd-kit/react/sortable", () => ({
  useSortable: (input: unknown) => {
    mockState.sortableInput = input;
    return {
      ref: vi.fn(),
      handleRef: mockState.sortableHandleRef,
      isDragging: false,
    };
  },
}));

vi.mock("./dnd", () => ({
  SORTABLE_PLUGINS: [],
}));

vi.mock("@/hooks/use-agents", () => ({
  useAgents: () => ({ data: [] }),
  useActiveAgentTaskIds: () => ({ data: new Map() }),
}));

vi.mock("@/hooks/use-labels", () => ({
  getLabelClasses: () => "",
  useTaskLabels: () => ({ data: mockState.labels }),
}));

vi.mock("@/hooks/use-tasks", () => ({
  useUpdateTask: () => ({ mutate: mockState.updateTask }),
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock("@/stores/ui", () => ({
  useUiStore: (
    selector: (state: { openTaskDetail: (taskId: string) => void }) => unknown,
  ) => selector({ openTaskDetail: mockState.openTaskDetail }),
}));

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Call supplier",
    status: "next",
    priority: null,
    projectId: "project-1",
    sectionId: "section-1",
    contexts: null,
    labels: [],
    dueDate: null,
    reviewAt: null,
    assigneeId: null,
    blockerReason: null,
    blocks: null,
    blockedBy: null,
    energyLevel: null,
    orderNums: null,
    recurrence: null,
    clarifyLastRunId: null,
    clarifyLastTouchedAt: null,
    clarifyReviewedAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

describe("KanbanCard status", () => {
  beforeEach(() => {
    mockState.labels = [];
    mockState.openTaskDetail.mockReset();
    mockState.sortableInput = undefined;
    mockState.sortableHandleRef.mockReset();
    mockState.updateTask.mockReset();
  });

  it("renders task status as a readable chip", () => {
    render(
      <KanbanCard
        task={makeTask({ status: "blocked" })}
        index={0}
        columnId="col:section-1"
      />,
    );

    const chip = screen.getByText("task.status.blocked");

    expect(chip).toBeInTheDocument();
  });

  it("omits internal statuses from the status menu", () => {
    render(
      <KanbanCard
        task={makeTask({ status: "next" })}
        index={0}
        columnId="col:section-1"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "task.status.next" }));

    expect(
      screen.queryByRole("menuitem", { name: "task.status.in_progress" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "task.status.blocked" }),
    ).not.toBeInTheDocument();
  });

  it("shows status icons in the status menu", () => {
    render(
      <KanbanCard
        task={makeTask({ status: "next" })}
        index={0}
        columnId="col:section-1"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "task.status.next" }));

    const waitingItem = screen.getByRole("menuitem", {
      name: "task.status.waiting",
    });
    expect(waitingItem.querySelector("svg")).not.toBeNull();
  });

  it("changes status from the status chip without opening task detail", () => {
    render(
      <KanbanCard
        task={makeTask({ status: "next" })}
        index={0}
        columnId="col:section-1"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "task.status.next" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "task.status.waiting" }));

    expect(mockState.updateTask).toHaveBeenCalledWith({
      taskId: "task-1",
      status: "waiting",
    });
    expect(mockState.openTaskDetail).not.toHaveBeenCalled();
  });

  it("opens task detail from the card button", () => {
    render(
      <KanbanCard
        task={makeTask({ status: "next" })}
        index={0}
        columnId="col:section-1"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Call supplier" }));

    expect(mockState.openTaskDetail).toHaveBeenCalledWith("task-1");
  });

  it("registers the task body button as the drag handle", () => {
    render(
      <KanbanCard
        task={makeTask({ status: "next" })}
        index={0}
        columnId="col:section-1"
      />,
    );

    const detailTarget = screen.getByRole("button", { name: "Call supplier" });

    expect(detailTarget.tagName).toBe("BUTTON");
    expect(mockState.sortableHandleRef).toHaveBeenCalledWith(detailTarget);
  });

  it("does not immediately activate drag for mouse clicks on the card body handle", () => {
    render(
      <KanbanCard
        task={makeTask({ status: "next" })}
        index={0}
        columnId="col:section-1"
      />,
    );

    const detailTarget = screen.getByRole("button", { name: "Call supplier" });
    const input = mockState.sortableInput as {
      sensors?: Array<{
        options?: {
          activationConstraints?: (
            event: PointerEvent,
            source: { element?: Element; handle?: Element },
          ) => unknown;
        };
      }>;
    };
    const pointerSensor = input.sensors?.find(
      (sensor) => typeof sensor.options?.activationConstraints === "function",
    );

    const constraints = pointerSensor?.options?.activationConstraints?.(
      {
        pointerType: "mouse",
        target: detailTarget,
      } as PointerEvent,
      { element: detailTarget, handle: detailTarget },
    );

    expect(Array.isArray(constraints)).toBe(true);
    expect((constraints as unknown[]).length).toBeGreaterThan(0);
  });

  it("renders due time when the due date has an explicit time", () => {
    render(
      <KanbanCard
        task={makeTask({
          status: "next",
          dueDate: new Date(2030, 0, 15, 9, 30),
        })}
        index={0}
        columnId="col:section-1"
      />,
    );

    expect(screen.getByText(/Jan 15.*9:30/)).toBeInTheDocument();
  });

  it("renders someday review date and time like a due date", () => {
    render(
      <KanbanCard
        task={makeTask({
          status: "someday",
          dueDate: null,
          reviewAt: new Date(2030, 0, 15, 12, 30),
        })}
        index={0}
        columnId="col:section-1"
      />,
    );

    expect(screen.getByText(/Jan 15.*12:30/)).toBeInTheDocument();
  });

});
