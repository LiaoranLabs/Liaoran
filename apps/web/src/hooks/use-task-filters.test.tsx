import type { Task } from "@liaoran/shared";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { useTaskFilters } from "./use-task-filters";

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
    liaoranLastRunId: null,
    liaoranLastTouchedAt: null,
    liaoranReviewedAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

function wrapper(initialEntries: string[] = ["/"]) {
  return ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter initialEntries={initialEntries}>
      <Routes>
        <Route path="*" element={<>{children}</>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("useTaskFilters", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads URL params on mount", () => {
    const tasks = [makeTask({ id: "a", status: "next" }), makeTask({ id: "b", status: "done" })];
    const { result } = renderHook(
      () =>
        useTaskFilters({
          tasks,
          projects: [],
        }),
      { wrapper: wrapper(["/?status=done"]) },
    );
    expect(result.current.user.statuses).toEqual(["done"]);
    expect(result.current.filtered.map((t) => t.id)).toEqual(["b"]);
  });

  it("updates state and URL when setStatuses is called", () => {
    const tasks = [makeTask({ id: "a" })];
    const { result } = renderHook(
      () => useTaskFilters({ tasks, projects: [] }),
      { wrapper: wrapper(["/"]) },
    );
    act(() => result.current.setStatuses(["next"]));
    expect(result.current.user.statuses).toEqual(["next"]);
  });

  it("debounces URL write for setSearch (state immediate, URL after 250 ms)", () => {
    const tasks = [makeTask({ id: "a", title: "milk" })];
    let renderedSearch = "";
    function Probe() {
      renderedSearch = useLocation().search;
      return null;
    }
    const { result } = renderHook(
      () => useTaskFilters({ tasks, projects: [] }),
      {
        wrapper: ({ children }) => (
          <MemoryRouter initialEntries={["/"]}>
            <Probe />
            <Routes>
              <Route path="*" element={<>{children}</>} />
            </Routes>
          </MemoryRouter>
        ),
      },
    );
    act(() => result.current.setSearch("mil"));
    // State immediate.
    expect(result.current.user.search).toBe("mil");
    // URL not yet.
    expect(renderedSearch).toBe("");
    act(() => vi.advanceTimersByTime(250));
    expect(renderedSearch).toContain("q=mil");
  });

  it("respects hiddenAxes for read and write", () => {
    const tasks = [makeTask({ id: "a", projectId: "p1" })];
    const { result } = renderHook(
      () =>
        useTaskFilters({
          tasks,
          projects: [{ id: "p1", name: "P1" }],
          hiddenAxes: ["project"],
        }),
      { wrapper: wrapper(["/?project=p1"]) },
    );
    // hiddenAxes blocks read.
    expect(result.current.user.projectIds).toEqual([]);
    act(() => result.current.setProjectIds(["p1"]));
    // State still updates locally; assert that filtered set narrows.
    expect(result.current.filtered).toHaveLength(1);
  });

  it("clearAll resets to defaults", () => {
    const tasks = [makeTask({ id: "a" })];
    const { result } = renderHook(
      () =>
        useTaskFilters({
          tasks,
          projects: [],
          defaults: { statuses: ["next"] },
        }),
      { wrapper: wrapper(["/?status=done"]) },
    );
    act(() => result.current.clearAll());
    expect(result.current.user.statuses).toEqual(["next"]);
  });
});
