import type { Task } from "@liaoran/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CalendarPage from "./calendar";

const state = vi.hoisted(() => ({
  tasks: [] as Task[],
  projects: [] as Array<{ id: string; name: string }>,
  useTasks: vi.fn(),
  updateTask: vi.fn(),
  createTask: vi.fn(),
  autoLiaoran: vi.fn(),
}));

vi.mock("@/hooks/use-tasks", () => ({
  useTasks: state.useTasks,
  useUpdateTask: () => ({ mutate: state.updateTask }),
  useCreateTask: () => ({
    mutateAsync: state.createTask,
    isPending: false,
  }),
}));

vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({ data: state.projects }),
}));

vi.mock("@/hooks/use-auto-liaoran", () => ({
  useAutoLiaoran: () => ({
    mutateAsync: state.autoLiaoran,
    isPending: false,
  }),
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: "en",
  }),
}));

vi.mock("@dnd-kit/react", () => ({
  CollisionPriority: { Low: 0 },
  DragDropProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  useDroppable: () => ({
    ref: vi.fn(),
    isDropTarget: false,
  }),
}));

vi.mock("@/components/sortable-task-item", () => ({
  SortableTaskItem: ({ task }: { task: Task }) => (
    <div data-testid={`task-${task.id}`}>{task.title}</div>
  ),
}));

vi.mock("@/components/task-detail-dialog", () => ({
  TaskDetailDialog: () => null,
}));

vi.mock("@/components/filters/task-filter-toolbar", () => ({
  TaskFilterToolbar: ({
    user,
    setStatuses,
  }: {
    user: { statuses: string[] };
    setStatuses: (statuses: string[]) => void;
  }) => (
    <div data-testid="calendar-filters">
      <span data-testid="calendar-statuses">{user.statuses.join(",")}</span>
      <button type="button" onClick={() => setStatuses(["done"])}>
        show done
      </button>
    </div>
  ),
}));

vi.mock("@/components/ui/inline-calendar", () => ({
  InlineCalendar: () => null,
}));

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Task",
    status: "next",
    priority: null,
    projectId: null,
    sectionId: null,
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

function renderCalendar() {
  render(
    <MemoryRouter initialEntries={["/calendar"]}>
      <CalendarPage />
    </MemoryRouter>,
  );
}

describe("CalendarPage filters", () => {
  beforeEach(() => {
    class IntersectionObserverStub {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }

    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    state.projects = [{ id: "project-1", name: "Project" }];
    state.tasks = [];
    state.updateTask.mockReset();
    state.createTask.mockReset();
    state.autoLiaoran.mockReset();
    state.useTasks.mockReset();
    state.useTasks.mockImplementation(() => ({
      data: state.tasks,
      isLoading: false,
    }));
  });

  it("uses task filters and keeps done archived rows out of overdue", () => {
    const today = new Date();
    const future = new Date(today);
    future.setDate(today.getDate() + 2);
    const past = new Date(today);
    past.setDate(today.getDate() - 2);

    state.tasks = [
      makeTask({
        id: "open-future",
        title: "Open future",
        status: "next",
        dueDate: future,
      }),
      makeTask({
        id: "done-future",
        title: "Done future",
        status: "done",
        dueDate: future,
      }),
      makeTask({
        id: "done-overdue",
        title: "Done overdue",
        status: "done",
        dueDate: past,
      }),
    ];

    renderCalendar();

    expect(state.useTasks).toHaveBeenCalledWith({ includeArchived: true });
    expect(screen.getByTestId("calendar-filters")).toBeInTheDocument();
    expect(screen.getByText("Open future")).toBeInTheDocument();
    expect(screen.queryByText("Done future")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "show done" }));

    expect(screen.queryByText("Open future")).not.toBeInTheDocument();
    expect(screen.getByText("Done future")).toBeInTheDocument();
    expect(screen.getByText("Done overdue")).toBeInTheDocument();
    expect(screen.queryByText("calendar.section.overdue")).not.toBeInTheDocument();
  });
});
