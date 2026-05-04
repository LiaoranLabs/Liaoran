import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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

vi.mock("@/stores/ui", () => ({
  useUiStore: (selector: (s: { openTaskDetail: () => void }) => unknown) =>
    selector({ openTaskDetail: () => {} }),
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
