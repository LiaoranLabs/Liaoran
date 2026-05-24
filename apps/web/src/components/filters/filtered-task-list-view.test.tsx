import type { Task } from "@liaoran/shared";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FilteredTaskListView } from "./filtered-task-list-view";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/task-detail-dialog", () => ({
  TaskDetailDialog: () => null,
}));
vi.mock("@/components/task-item", () => ({
  TaskItem: ({ task }: { task: Task }) => (
    <div data-testid={`task-${task.id}`}>{task.title}</div>
  ),
}));

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    title: "Task",
    status: "next",
    priority: null,
    projectId: null,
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
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as Task;
}

function withWrappers(ui: React.ReactNode) {
  const qc = new QueryClient();
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/"]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe("FilteredTaskListView", () => {
  it("renders title and the filtered task list", () => {
    render(
      withWrappers(
        <FilteredTaskListView
          title="My title"
          tasks={[makeTask({ id: "a", title: "Alpha" })]}
          projects={[]}
        />,
      ),
    );
    expect(screen.getByText("My title")).toBeInTheDocument();
    expect(screen.getByTestId("task-a")).toBeInTheDocument();
  });

  it("shows empty message when no tasks pass the filter", () => {
    render(
      withWrappers(
        <FilteredTaskListView
          title="T"
          tasks={[]}
          projects={[]}
          emptyMessage="custom-empty"
        />,
      ),
    );
    expect(screen.getByText("custom-empty")).toBeInTheDocument();
  });

  it("sorts with the supplied dynamic order scope", () => {
    render(
      withWrappers(
        <FilteredTaskListView
          title="T"
          tasks={[
            makeTask({
              id: "legacy-first",
              title: "Legacy first",
              orderNum: 1,
              orderNums: { "filter:test": 131072 },
            }),
            makeTask({
              id: "scope-first",
              title: "Scope first",
              orderNum: 2,
              orderNums: { "filter:test": 65536 },
            }),
          ]}
          projects={[]}
          orderScope="filter:test"
        />,
      ),
    );

    expect(
      screen.getAllByTestId(/^task-/).map((node) => node.textContent),
    ).toEqual(["Scope first", "Legacy first"]);
  });

  it("groupBy='overdueVsToday' renders Overdue and Today sections", () => {
    const overdueTask = makeTask({
      id: "od",
      title: "Overdue",
      dueDate: new Date(Date.now() - 86_400_000),
    });
    const todayTask = makeTask({
      id: "td",
      title: "Today",
      dueDate: new Date(),
    });
    render(
      withWrappers(
        <FilteredTaskListView
          title="T"
          tasks={[overdueTask, todayTask]}
          projects={[]}
          groupBy="overdueVsToday"
        />,
      ),
    );
    expect(screen.getByText("today.overdue")).toBeInTheDocument();
    expect(screen.getByText("today.today")).toBeInTheDocument();
    expect(screen.getByTestId("task-od")).toBeInTheDocument();
    expect(screen.getByTestId("task-td")).toBeInTheDocument();
  });
});
