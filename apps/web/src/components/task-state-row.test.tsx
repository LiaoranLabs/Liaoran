// @vitest-environment jsdom
import { buildTaskUpdatePatch, type Task } from "@liaoran/shared";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { TaskStateRow } from "./task-state-row";

const sourceState = vi.hoisted(() => ({
  source: null as { title: string; description: null; checklist: null } | null,
  sync: { mutate: vi.fn(), isPending: false },
}));
vi.mock("@liaoran/shared/hooks/use-task-source", () => ({
  useTaskSource: () => sourceState,
}));
vi.mock("@/api/client", () => ({ api: {} }));
vi.mock("@/lib/local-first", () => ({ localFirstClient: {} }));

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

it.each(["recurrence", "date", "time"])(
  "editing %s from the state row preserves task status and its reason",
  async (field) => {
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
        root.render(
          <TaskStateRow task={task} patch={patch} onClose={vi.fn()} />,
        ),
      );
      const trigger = container.querySelector(
        'button[aria-label="task.detail.scheduleFor"]',
      ) as HTMLButtonElement;
      await act(() => trigger.click());
      if (field === "recurrence") {
        const repeat = document.querySelector(
          'select[aria-label="task.detail.recurrence"]',
        ) as HTMLSelectElement;
        await act(() => {
          repeat.value = "weekly";
          repeat.dispatchEvent(new Event("change", { bubbles: true }));
        });
      } else {
        const selector =
          field === "date"
            ? 'button[aria-label="2026-09-26"]'
            : 'button[aria-label="task.detail.clearTime"]';
        await act(() =>
          (document.querySelector(selector) as HTMLButtonElement).click(),
        );
      }
      await act(() => trigger.click());
      expect(patch).toHaveBeenCalledTimes(1);
      expect(patch.mock.calls[0][0]).not.toHaveProperty("status");
      expect(patch.mock.calls[0][0]).not.toHaveProperty("reviewAt");
      const updated = {
        ...task,
        ...buildTaskUpdatePatch(task, patch.mock.calls[0][0]),
      };
      expect(updated.status).toBe("blocked");
      expect(updated.blockerReason).toBe("Paused by user");
      if (field === "recurrence")
        expect(updated.recurrence?.rule).toBe("weekly");
      else if (field === "date")
        expect(updated.dueDate).not.toEqual(task.dueDate);
      else expect(updated.time).toBeNull();
    } finally {
      await act(() => root.unmount());
      container.remove();
    }
  },
);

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

it.each([false, true])(
  "shows source sync only for sourced tasks (%s)",
  async (hasSource) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    sourceState.source = hasSource
      ? { title: "Source", description: null, checklist: null }
      : null;
    sourceState.sync.mutate.mockClear();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(() =>
        root.render(
          <TaskStateRow
            task={{
              id: "source-task",
              title: "Task",
              kind: "user",
              status: "inbox",
              createdAt: new Date(),
              updatedAt: new Date(),
            }}
            patch={vi.fn()}
            onClose={vi.fn()}
          />,
        ),
      );
      const trigger = container.querySelector(
        'button[aria-label="task.detail.moreActions"]',
      ) as HTMLButtonElement;
      await act(() => trigger.click());
      const findAction = () =>
        [...document.querySelectorAll('[role="menuitem"]')].find(
          (item) => item.textContent === "task.source.sync",
        ) as HTMLElement | undefined;
      const action = findAction();
      expect(!!action).toBe(hasSource);
      if (action) {
        await act(() => action.click());
        expect(confirm).toHaveBeenCalledWith("task.source.syncConfirm");
        expect(sourceState.sync.mutate).not.toHaveBeenCalled();
        confirm.mockReturnValue(true);
        await act(() => trigger.click());
        await act(() => findAction()!.click());
        expect(sourceState.sync.mutate).toHaveBeenCalledTimes(1);
      }
    } finally {
      await act(() => root.unmount());
      container.remove();
      sourceState.source = null;
      confirm.mockRestore();
    }
  },
);
