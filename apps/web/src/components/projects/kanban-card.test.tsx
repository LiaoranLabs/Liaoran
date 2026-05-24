import type { Task } from "@liaoran/shared";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanCard } from "./kanban-card";

const mockState = vi.hoisted(() => ({
  labels: [] as Array<{ name: string; color: string | null }>,
}));

vi.mock("@dnd-kit/react/sortable", () => ({
  useSortable: () => ({ ref: vi.fn(), isDragging: false }),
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

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock("@/stores/ui", () => ({
  useUiStore: (
    selector: (state: { openTaskDetail: (taskId: string) => void }) => unknown,
  ) => selector({ openTaskDetail: vi.fn() }),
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
  });

  it("renders task status as a readable chip", () => {
    const { container } = render(
      <KanbanCard
        task={makeTask({ status: "blocked" })}
        index={0}
        columnId="col:section-1"
      />,
    );

    const chip = screen.getByText("task.status.blocked");

    expect(chip).toHaveClass("border-status-blocked-border");
    expect(container.querySelector('[title="blocked"]')).not.toBeInTheDocument();
  });

  it("renders priority and energy on a separate row from labels and contexts", () => {
    mockState.labels = [{ name: "client", color: null }];

    render(
      <KanbanCard
        task={makeTask({
          priority: "medium",
          energyLevel: "medium",
          contexts: JSON.stringify(["@phone"]),
        })}
        index={0}
        columnId="col:section-1"
      />,
    );

    const priorityEnergyRow = screen.getByTestId(
      "kanban-card-priority-energy-row",
    );
    const metadataRow = screen.getByTestId("kanban-card-metadata-row");

    expect(priorityEnergyRow).toHaveTextContent("task.priority.medium");
    expect(priorityEnergyRow).toHaveTextContent("task.energy.medium");
    expect(priorityEnergyRow).not.toHaveTextContent("client");
    expect(priorityEnergyRow).not.toHaveTextContent("@phone");
    expect(metadataRow).toHaveTextContent("client");
    expect(metadataRow).toHaveTextContent("@phone");
    expect(metadataRow).not.toHaveTextContent("task.priority.medium");
    expect(metadataRow).not.toHaveTextContent("task.energy.medium");
  });

  it("right-aligns due time on the priority and energy row", () => {
    mockState.labels = [{ name: "client", color: null }];

    render(
      <KanbanCard
        task={makeTask({
          priority: "medium",
          energyLevel: "medium",
          contexts: JSON.stringify(["@phone"]),
          dueDate: new Date("2030-01-15T12:00:00Z"),
        })}
        index={0}
        columnId="col:section-1"
      />,
    );

    const priorityEnergyRow = screen.getByTestId(
      "kanban-card-priority-energy-row",
    );
    const timeGroup = screen.getByTestId("kanban-card-time-group");
    const metadataRow = screen.getByTestId("kanban-card-metadata-row");

    expect(priorityEnergyRow).toContainElement(timeGroup);
    expect(timeGroup).toHaveClass("ml-auto");
    expect(timeGroup).toHaveTextContent("Jan 15");
    expect(metadataRow).not.toHaveTextContent("Jan 15");
  });
});
