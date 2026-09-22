// @vitest-environment jsdom
import { buildTaskUpdatePatch, type Task } from "@liaoran/shared";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { TaskStateRow } from "./task-state-row";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ locale: "en", t: (key: string) => key }),
}));
vi.mock("@/hooks/use-agents", () => ({
  useAgents: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-tasks", () => ({
  useDeleteTask: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/use-app-config", () => ({ useIsDevMode: () => false }));

it("editing Repeat from the state row keeps a blocked task paused", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const task: Task = {
    id: "paused-task",
    title: "Paused",
    kind: "user",
    status: "blocked",
    blockerReason: "Paused by user",
    dueDate: new Date("2026-09-24T21:15:00Z"),
    time: "09:15",
    timezone: "Pacific/Auckland",
    recurrence: { rule: "daily", strategy: "fluid" },
    createdAt: new Date("2026-09-23T00:00:00Z"),
    updatedAt: new Date("2026-09-23T00:00:00Z"),
  };
  const patch = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(() =>
      root.render(<TaskStateRow task={task} patch={patch} onClose={vi.fn()} />),
    );
    const trigger = container.querySelector(
      'button[aria-label="task.detail.scheduleFor"]',
    ) as HTMLButtonElement;
    await act(() => trigger.click());
    const repeat = document.querySelector(
      'select[aria-label="task.detail.recurrence"]',
    ) as HTMLSelectElement;
    await act(() => {
      repeat.value = "weekly";
      repeat.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => trigger.click());
    expect(patch).toHaveBeenCalledTimes(1);
    const updated = {
      ...task,
      ...buildTaskUpdatePatch(task, patch.mock.calls[0][0]),
    };
    expect(updated.status).toBe("blocked");
    expect(updated.blockerReason).toBe("Paused by user");
    expect(updated.recurrence?.rule).toBe("weekly");
  } finally {
    await act(() => root.unmount());
    container.remove();
  }
});

it("renders the task state and all scheduling action buttons", () => {
  const task: Task = {
    id: "task-1",
    title: "Test task",
    kind: "user",
    status: "inbox",
    createdAt: new Date("2026-09-23T00:00:00Z"),
    updatedAt: new Date("2026-09-23T00:00:00Z"),
  };
  const html = renderToStaticMarkup(
    <TaskStateRow task={task} patch={vi.fn()} onClose={vi.fn()} />,
  );

  expect(html).toContain('aria-label="task.detail.state.inbox"');
  expect(html).toContain('aria-label="task.detail.noProject"');
  expect(html).toContain('aria-label="task.detail.scheduleFor"');
  expect(html).toContain('aria-label="task.detail.state.someday"');
  expect(html).toContain('aria-label="task.detail.state.waiting"');
});
