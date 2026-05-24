import type { Section, Task } from "@liaoran/shared";
import { act, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanBoard } from "./kanban-board";

const mockState = vi.hoisted(() => ({
  sections: [] as Section[],
  updateTaskMutate: vi.fn(),
  dragHandlers: null as null | {
    onDragStart: (event: unknown) => void;
    onDragOver: (event: unknown) => void;
    onDragEnd: (event: unknown) => void;
  },
}));

vi.mock("@dnd-kit/react", () => ({
  DragDropProvider: ({
    children,
    onDragStart,
    onDragOver,
    onDragEnd,
  }: {
    children: React.ReactNode;
    onDragStart: (event: unknown) => void;
    onDragOver: (event: unknown) => void;
    onDragEnd: (event: unknown) => void;
  }) => {
    mockState.dragHandlers = { onDragStart, onDragOver, onDragEnd };
    return <div>{children}</div>;
  },
}));

vi.mock("@/hooks/use-sections", () => ({
  useSections: () => ({ data: mockState.sections }),
  useUpdateSection: () => ({ mutate: vi.fn() }),
  useCreateSection: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock("@/hooks/use-tasks", () => ({
  useUpdateTask: () => ({ mutate: mockState.updateTaskMutate }),
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock("./kanban-column", () => ({
  KanbanColumn: ({
    column,
  }: {
    column: {
      title: string;
      section: Section | null;
      tasks: Task[];
      taskOrderScope: string;
      createTaskOrderNum: number;
    };
  }) => (
    <section
      aria-label={column.title}
      data-section-id={column.section?.id ?? "unsorted"}
      data-task-order-scope={column.taskOrderScope}
      data-create-task-order-num={column.createTaskOrderNum}
    >
      <h2>{column.title}</h2>
      {column.tasks.map((task) => (
        <div key={task.id} data-testid="kanban-test-task">
          {task.id}
        </div>
      ))}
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
    orderNum: null,
    orderNums: null,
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
    mockState.updateTaskMutate.mockReset();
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

  it("computes new task order in the column's dynamic scope after the visible bottom card", () => {
    render(
      <KanbanBoard
        projectId="project-1"
        tasks={[
          makeTask({ id: "first", orderNum: 10, orderNums: null }),
          makeTask({ id: "second", orderNum: 20, orderNums: null }),
        ]}
      />,
    );

    expect(screen.getByLabelText("Planned")).toHaveAttribute(
      "data-create-task-order-num",
      "163840",
    );
    expect(screen.getByLabelText("Planned")).toHaveAttribute(
      "data-task-order-scope",
      "project:project-1:kanban:section-1",
    );
  });

  it("orders cards by scoped kanban order independently from legacy task-list order", () => {
    render(
      <KanbanBoard
        projectId="project-1"
        tasks={[
          makeTask({
            id: "task-list-first",
            orderNum: 1,
            orderNums: { "project:project-1:kanban:section-1": 131072 },
          }),
          makeTask({
            id: "kanban-first",
            orderNum: 2,
            orderNums: { "project:project-1:kanban:section-1": 65536 },
          }),
        ]}
      />,
    );

    expect(
      within(screen.getByLabelText("Planned"))
        .getAllByTestId("kanban-test-task")
        .map((node) => node.textContent),
    ).toEqual(["kanban-first", "task-list-first"]);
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

  it("persists cross-section drops in the target column's dynamic order scope", () => {
    const sourceSection = makeSection({
      id: "source-section",
      title: "Source",
    });
    const targetSection = makeSection({
      id: "target-section",
      title: "Target",
      orderNum: 2,
    });
    const movedTask = makeTask({
      id: "moved-task",
      sectionId: sourceSection.id,
      orderNum: 1,
      orderNums: null,
    });
    const beforeTask = makeTask({
      id: "before-task",
      sectionId: targetSection.id,
      orderNum: 2,
      orderNums: null,
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    const afterTask = makeTask({
      id: "after-task",
      sectionId: targetSection.id,
      orderNum: 3,
      orderNums: null,
      createdAt: new Date("2026-01-02T00:00:00Z"),
    });
    mockState.sections = [sourceSection, targetSection];

    render(
      <KanbanBoard
        projectId="project-1"
        tasks={[movedTask, beforeTask, afterTask]}
      />,
    );

    act(() => {
      mockState.dragHandlers?.onDragStart({
        operation: {
          source: {
            id: movedTask.id,
            data: { type: "task", task: movedTask },
          },
        },
      });
    });
    act(() => {
      mockState.dragHandlers?.onDragOver({
        operation: {
          source: {
            id: movedTask.id,
            data: { type: "task", task: movedTask },
            manager: {
              dragOperation: {
                position: { current: { x: 0, y: 0 } },
                shape: { current: { center: { x: 0, y: 0 } } },
              },
            },
          },
          target: {
            id: afterTask.id,
            data: { type: "task", task: afterTask },
            shape: { center: { x: 0, y: 10 } },
          },
        },
      });
    });
    act(() => {
      mockState.dragHandlers?.onDragEnd({
        canceled: false,
      });
    });

    expect(mockState.updateTaskMutate).toHaveBeenCalledWith({
      taskId: movedTask.id,
      sectionId: targetSection.id,
      orderNums: {
        "project:project-1:kanban:target-section": 98304,
      },
    });
  });

  it("keeps unrelated section order stable during drag preview", () => {
    const sourceSection = makeSection({
      id: "source-section",
      title: "Source",
    });
    const targetSection = makeSection({
      id: "target-section",
      title: "Target",
      orderNum: 2,
    });
    const unrelatedSection = makeSection({
      id: "unrelated-section",
      title: "Unrelated",
      orderNum: 3,
    });
    const movedTask = makeTask({
      id: "moved-task",
      sectionId: sourceSection.id,
      orderNum: null,
      orderNums: null,
    });
    const unrelatedSecond = makeTask({
      id: "unrelated-second",
      sectionId: unrelatedSection.id,
      orderNum: 1,
      orderNums: {
        "project:project-1:kanban:unrelated-section": 2,
      },
    });
    const unrelatedFirst = makeTask({
      id: "unrelated-first",
      sectionId: unrelatedSection.id,
      orderNum: 2,
      orderNums: {
        "project:project-1:kanban:unrelated-section": 1,
      },
    });
    mockState.sections = [sourceSection, targetSection, unrelatedSection];

    render(
      <KanbanBoard
        projectId="project-1"
        tasks={[movedTask, unrelatedSecond, unrelatedFirst]}
      />,
    );

    expect(
      within(screen.getByLabelText("Unrelated"))
        .getAllByTestId("kanban-test-task")
        .map((node) => node.textContent),
    ).toEqual(["unrelated-first", "unrelated-second"]);

    act(() => {
      mockState.dragHandlers?.onDragStart({
        operation: {
          source: {
            id: movedTask.id,
            data: { type: "task", task: movedTask },
          },
        },
      });
      mockState.dragHandlers?.onDragOver({
        operation: {
          source: {
            id: movedTask.id,
            data: { type: "task", task: movedTask },
            manager: {
              dragOperation: {
                position: { current: { x: 0, y: 0 } },
                shape: { current: { center: { x: 0, y: 0 } } },
              },
            },
          },
          target: {
            id: "col:target-section",
            data: { type: "column" },
          },
        },
      });
    });

    expect(
      within(screen.getByLabelText("Unrelated"))
        .getAllByTestId("kanban-test-task")
        .map((node) => node.textContent),
    ).toEqual(["unrelated-first", "unrelated-second"]);
  });
});
