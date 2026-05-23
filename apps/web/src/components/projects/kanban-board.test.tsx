import type { Section, Task } from "@liaoran/shared";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanBoard } from "./kanban-board";

const mockState = vi.hoisted(() => ({
  sections: [] as Section[],
  dragHandlers: null as null | {
    onDragStart: (event: unknown) => void;
    onDragOver: (event: unknown) => void;
  },
}));

vi.mock("@dnd-kit/react", () => ({
  DragDropProvider: ({
    children,
    onDragStart,
    onDragOver,
  }: {
    children: React.ReactNode;
    onDragStart: (event: unknown) => void;
    onDragOver: (event: unknown) => void;
  }) => {
    mockState.dragHandlers = { onDragStart, onDragOver };
    return <div>{children}</div>;
  },
}));

vi.mock("@/hooks/use-sections", () => ({
  useSections: () => ({ data: mockState.sections }),
  useUpdateSection: () => ({ mutate: vi.fn() }),
  useCreateSection: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock("@/hooks/use-tasks", () => ({
  useUpdateTask: () => ({ mutate: vi.fn() }),
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock("./kanban-column", () => ({
  KanbanColumn: ({
    column,
  }: {
    column: { title: string; section: Section | null };
  }) => (
    <section data-section-id={column.section?.id ?? "unsorted"}>
      {column.title}
    </section>
  ),
}));

function makeSection(overrides: Partial<Section> = {}): Section {
  return {
    id: "section-1",
    projectId: "project-1",
    title: "Planned",
    description: null,
    orderNum: 1,
    isCollapsed: false,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Task",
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
    energy: null,
    clarifyLastRunId: null,
    clarifyLastTouchedAt: null,
    clarifyReviewedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

describe("KanbanBoard section columns", () => {
  beforeEach(() => {
    mockState.sections = [makeSection()];
    mockState.dragHandlers = null;
  });

  it("hides the unsorted column when no tasks are unsorted", () => {
    render(
      <KanbanBoard
        projectId="project-1"
        tasks={[makeTask({ id: "sectioned-task" })]}
      />,
    );

    expect(screen.queryByText("kanban.unsorted")).not.toBeInTheDocument();
    expect(screen.getByText("Planned")).toBeInTheDocument();
  });

  it("shows the unsorted column when at least one task is unsorted", () => {
    render(
      <KanbanBoard
        projectId="project-1"
        tasks={[makeTask({ id: "unsorted-task", sectionId: null })]}
      />,
    );

    expect(screen.getByText("kanban.unsorted")).toBeInTheDocument();
  });

  it("keeps the unsorted column mounted while dragging its last task out", () => {
    const unsortedTask = makeTask({
      id: "unsorted-task",
      sectionId: null,
    });

    render(
      <KanbanBoard
        projectId="project-1"
        tasks={[unsortedTask]}
      />,
    );

    expect(screen.getByText("kanban.unsorted")).toBeInTheDocument();

    act(() => {
      mockState.dragHandlers?.onDragStart({
        operation: {
          source: {
            id: unsortedTask.id,
            data: { type: "task", task: unsortedTask },
          },
        },
      });
      mockState.dragHandlers?.onDragOver({
        operation: {
          source: {
            id: unsortedTask.id,
            data: { type: "task", task: unsortedTask },
            manager: {
              dragOperation: {
                position: { current: { x: 0, y: 0 } },
                shape: { current: { center: { x: 0, y: 0 } } },
              },
            },
          },
          target: {
            id: "col:section-1",
            data: { type: "column" },
          },
        },
      });
    });

    expect(screen.getByText("kanban.unsorted")).toBeInTheDocument();
  });
});
