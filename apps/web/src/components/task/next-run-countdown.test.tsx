// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { taskDueDate, type Task } from "@liaoran/shared";
import { useNextRunCountdown } from "./next-run-countdown";

const state = vi.hoisted(() => ({ locale: "en" as "en" | "zh-CN" }));
vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ locale: state.locale }),
}));

const NOW = new Date("2026-10-08T04:00:00Z");
const MINUTE_MS = 60_000;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
  state.locale = "en";
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function task(dueDate: Date, overrides: Partial<Task> = {}): Task {
  return {
    id: "scheduled-task",
    title: "Recurring task",
    status: "next",
    assigneeId: "liaoran",
    dueDate,
    time: "12:00",
    timezone: "Asia/Singapore",
    recurrence: { rule: "interval", intervalMinutes: 60, strategy: "fluid" },
    ...overrides,
  } as Task;
}

function Countdown({ task, enabled }: { task: Task; enabled: boolean }) {
  const value = useNextRunCountdown(task, enabled);
  return <span>{value?.text ?? "No scheduled run"}</span>;
}

async function render(task: Task, enabled = true) {
  await act(() => root.render(<Countdown task={task} enabled={enabled} />));
}

it.each([
  ["en", "Next run · in 8 minutes", "Waiting to run"],
  ["zh-CN", "下次处理 · 8分钟后", "等待执行"],
] as const)("uses future and due labels in %s", async (locale, future, waiting) => {
  state.locale = locale;
  await render(task(new Date(NOW.getTime() + 8 * MINUTE_MS)));
  expect(container.textContent).toBe(future);
  await render(task(new Date(NOW.getTime() - 8 * MINUTE_MS)));
  expect(container.textContent).toBe(waiting);
});

it("switches to waiting exactly at the trigger without a task update", async () => {
  await render(task(new Date(NOW.getTime() + 15_000)));
  expect(container.textContent).toContain("Next run");
  await act(() => vi.advanceTimersByTimeAsync(14_999));
  expect(container.textContent).toContain("Next run");
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(container.textContent).toBe("Waiting to run");
});

it("refreshes immediately if the trigger passes between render and effects", async () => {
  const scheduled = task(new Date(NOW.getTime() + 15_000));
  function DelayedCommit() {
    const value = useNextRunCountdown(scheduled, true);
    useLayoutEffect(() => {
      vi.setSystemTime(new Date(NOW.getTime() + 20_000));
    }, []);
    return <span>{value?.text}</span>;
  }
  await act(() => root.render(<DelayedCommit />));
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(container.textContent).toBe("Waiting to run");
});

it("keeps waiting at the grace boundary and expires immediately afterward", async () => {
  await render(task(new Date(NOW.getTime() - 60 * MINUTE_MS)));
  expect(container.textContent).toBe("Waiting to run");
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(container.textContent).toBe("No scheduled run");
});

it("refreshes after returning to a tab whose timer was suspended", async () => {
  await render(task(new Date(NOW.getTime() + MINUTE_MS)));
  vi.setSystemTime(new Date(NOW.getTime() + 9 * MINUTE_MS));
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  await act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(container.textContent).toBe("Waiting to run");
});

it("uses the date-only midnight trigger rather than the stored end of day", async () => {
  vi.setSystemTime(new Date("2026-10-08T16:08:00Z"));
  await render(task(taskDueDate("2026-10-09", null, "Asia/Singapore"), {
    time: null,
  }));
  expect(container.textContent).toBe("Waiting to run");
});

it.each(["blocked", "someday", "done", "archived"] as const)(
  "does not show a countdown for %s tasks",
  async (status) => {
    await render(task(new Date(NOW.getTime() + MINUTE_MS), { status }));
    expect(container.textContent).toBe("No scheduled run");
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("cancels countdown refreshes while execution is active or disabled", async () => {
  const scheduled = task(new Date(NOW.getTime() + MINUTE_MS));
  await render(scheduled);
  expect(vi.getTimerCount()).toBe(1);
  await render(scheduled, false);
  expect(container.textContent).toBe("No scheduled run");
  expect(vi.getTimerCount()).toBe(0);
});
