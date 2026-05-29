import type { Task, TaskStatus } from "@liaoran/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TaskStateRow } from "./task-state-row";

const mocks = vi.hoisted(() => ({
  deleteTask: vi.fn(),
  locale: "en" as "en" | "zh-CN",
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ locale: mocks.locale, t: (key: string) => key }),
}));

vi.mock("@/hooks/use-tasks", () => ({
  useDeleteTask: () => ({ mutate: mocks.deleteTask }),
}));

vi.mock("@/hooks/use-agents", () => ({
  useAgents: () => ({ data: [] }),
}));

vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({ data: [] }),
}));

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Reply to investor",
    status: "next",
    priority: null,
    projectId: null,
    sectionId: null,
    contexts: null,
    labels: [],
    dueDate: null,
    startDate: null,
    reviewAt: null,
    completedAt: null,
    assigneeId: null,
    blockerReason: null,
    blocks: null,
    blockedBy: null,
    energyLevel: null,
    orderNums: null,
    recurrence: null,
    attachments: null,
    checklist: null,
    clarifyLastRunId: null,
    clarifyLastTouchedAt: null,
    clarifyReviewedAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

describe("TaskStateRow closed task actions", () => {
  beforeEach(() => {
    mocks.deleteTask.mockReset();
    mocks.locale = "en";
  });

  it.each(["done", "archived"] as TaskStatus[])(
    "moves the Next action into the more menu for %s tasks",
    async (status) => {
      const patch = vi.fn();

      render(
        <TaskStateRow
          task={makeTask({
            status,
            completedAt:
              status === "done" ? new Date("2026-05-02T00:00:00Z") : null,
          })}
          patch={patch}
          onClose={vi.fn()}
        />,
      );

      expect(
        screen.queryByRole("button", { name: "task.markDone" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "task.markUndone" }),
      ).not.toBeInTheDocument();

      fireEvent.click(
        screen.getByRole("button", { name: "task.detail.moreActions" }),
      );
      fireEvent.click(
        await screen.findByRole("menuitem", {
          name: "task.detail.state.next",
        }),
      );

      expect(patch).toHaveBeenCalledWith({
        status: "next",
        blockerReason: null,
        reviewAt: null,
        completedAt: null,
      });
    },
  );

  it("shows the Next menu action for open tasks that are not already next", async () => {
    const patch = vi.fn();

    render(
      <TaskStateRow
        task={makeTask({
          status: "waiting",
          blockerReason: "client reply",
        })}
        patch={patch}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "task.markDone" }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "task.detail.moreActions" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "task.detail.state.next",
      }),
    );

    expect(patch).toHaveBeenCalledWith({
      status: "next",
      blockerReason: null,
      reviewAt: null,
      completedAt: null,
    });
  });

  it("does not show a redundant Next menu action for next tasks", () => {
    render(
      <TaskStateRow task={makeTask()} patch={vi.fn()} onClose={vi.fn()} />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "task.detail.moreActions" }),
    );

    expect(
      screen.queryByRole("menuitem", { name: "task.detail.state.next" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["inbox", "task.detail.state.inbox"],
    ["reference", "task.detail.state.reference"],
  ] as const)(
    "does not show a redundant %s menu action",
    (status, actionName) => {
      render(
        <TaskStateRow
          task={makeTask({ status })}
          patch={vi.fn()}
          onClose={vi.fn()}
        />,
      );

      fireEvent.click(
        screen.getByRole("button", { name: "task.detail.moreActions" }),
      );

      expect(
        screen.queryByRole("menuitem", { name: actionName }),
      ).not.toBeInTheDocument();
    },
  );

  it("shows recurrence controls inside the schedule picker", () => {
    render(
      <TaskStateRow
        task={makeTask({
          dueDate: new Date("2026-05-10T00:00:00Z"),
          recurrence: { rule: "weekly", strategy: "fluid" },
        })}
        patch={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /task\.detail\.scheduleFor/ }),
    );

    expect(screen.getByText("task.detail.recurrence")).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("weekly");
  });

  it("shows explicit due time in the scheduled state chip", () => {
    render(
      <TaskStateRow
        task={makeTask({
          dueDate: new Date(2026, 4, 10, 9, 30),
        })}
        patch={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/task\.detail\.state\.scheduled/)).toHaveTextContent(
      /9:30/,
    );
  });

  it("shows explicit review time in the someday state chip", () => {
    render(
      <TaskStateRow
        task={makeTask({
          status: "someday",
          reviewAt: new Date(2026, 4, 10, 14, 15),
        })}
        patch={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/May 10.*2:15/)).toBeInTheDocument();
  });

  it("localizes scheduled date chips with the app locale", () => {
    mocks.locale = "zh-CN";

    render(
      <TaskStateRow
        task={makeTask({
          dueDate: new Date(2026, 4, 10, 9, 30),
        })}
        patch={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/5月10日.*9:30/)).toBeInTheDocument();
    expect(screen.queryByText(/May 10/)).not.toBeInTheDocument();
  });
});
