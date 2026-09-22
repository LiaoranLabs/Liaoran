import { DateField } from "./meta-field";
// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  deviceTimezone,
  taskDueDate,
  timeInTimezone,
  zonedTaskDate,
  type TaskSchedule,
} from "@liaoran/shared";
import { ScheduleCalendar, type ScheduleChange } from "./schedule-calendar";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ locale: "en", t: (key: string) => key }),
}));
vi.mock("@/hooks/use-app-config", () => ({ useIsDevMode: () => false }));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
});

it("edits in the device timezone and automatically saves it with the complete schedule", async () => {
  const onChange = vi.fn();
  const timezone = deviceTimezone();
  const dueDate = taskDueDate("2026-09-24", "09:15", "Pacific/Auckland");
  const time = timeInTimezone(dueDate, timezone);
  function Editor() {
    const [value, setValue] = useState<TaskSchedule>({
      dueDate,
      time: "09:15",
      timezone: "Pacific/Auckland",
    });
    return (
      <ScheduleCalendar
        value={value}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    );
  }
  await act(() => root.render(<Editor />));
  const selected = container.querySelector('button[aria-pressed="true"]');
  expect(selected?.getAttribute("aria-label")).toBe(
    zonedTaskDate(dueDate, timezone).toString(),
  );
  expect(container.textContent).not.toContain("task.detail.timezone");
  await act(() =>
    (
      container.querySelector(
        'button[aria-label="2026-09-25"]',
      ) as HTMLButtonElement
    ).click(),
  );
  expect(onChange).toHaveBeenLastCalledWith({
    dueDate: taskDueDate("2026-09-25", time, timezone),
    time,
    timezone,
    recurrence: null,
  });
});

it("date-only edits keep Time=None and explicit time can be cleared", async () => {
  const timezone = deviceTimezone();
  let latest: ScheduleChange = {
    dueDate: taskDueDate("2026-09-24", "00:00", timezone),
    time: "00:00",
    timezone,
    recurrence: { rule: "daily", strategy: "fluid" },
  };
  function Editor() {
    const [value, setValue] = useState(latest);
    return (
      <ScheduleCalendar
        value={value}
        onChange={(next) => {
          latest = next;
          setValue(next);
        }}
      />
    );
  }
  await act(() => root.render(<Editor />));
  await act(() =>
    (
      container.querySelector(
        'button[aria-label="task.detail.clearTime"]',
      ) as HTMLButtonElement
    ).click(),
  );
  expect(latest.time).toBeNull();
  expect(latest.dueDate).toEqual(taskDueDate("2026-09-24", null, timezone));
  await act(() =>
    (
      container.querySelector(
        'button[aria-label="2026-09-25"]',
      ) as HTMLButtonElement
    ).click(),
  );
  expect(latest).toEqual({
    dueDate: taskDueDate("2026-09-25", null, timezone),
    time: null,
    timezone,
    recurrence: { rule: "daily", strategy: "fluid" },
  });
});

it("closing the schedule editor leaves legacy tasks untouched and commits edits once", async () => {
  const onChange = vi.fn();
  const schedule = {
    dueDate: new Date(2026, 8, 24, 9),
    time: null,
    timezone: null,
  };
  await act(() =>
    root.render(
      <DateField
        labelKey="task.detail.dueDate"
        schedule={schedule}
        recurrence={{ rule: "daily", strategy: "fluid" }}
        supportsRecurrence
        onChange={onChange}
      />,
    ),
  );
  const trigger = container.querySelector("button")!;
  await act(() => trigger.click());
  await act(() => trigger.click());
  expect(onChange).not.toHaveBeenCalled();
  await act(() => trigger.click());
  const day = document.querySelector(
    'button[aria-label="2026-09-25"]',
  ) as HTMLButtonElement;
  expect(day).not.toBeNull();
  await act(() => day.click());
  expect(onChange).not.toHaveBeenCalled();
  await act(() => trigger.click());
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange.mock.calls[0][0]).toMatchObject({
    time: "09:00",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    recurrence: { rule: "daily", strategy: "fluid" },
  });
});

it.each(["Pacific/Auckland", null])(
  "changing or clearing recurrence keeps the existing %s timezone and execution time",
  async (timezone) => {
    const onChange = vi.fn();
    const schedule = {
      dueDate: new Date("2026-09-24T21:15:00Z"),
      time: timezone ? "09:15" : null,
      timezone,
    };
    await act(() =>
      root.render(
        <DateField
          labelKey="task.detail.dueDate"
          schedule={schedule}
          recurrence={{ rule: "daily", strategy: "fluid" }}
          supportsRecurrence
          onChange={onChange}
        />,
      ),
    );
    const trigger = container.querySelector("button")!;
    await act(() => trigger.click());
    const repeat = document.querySelector(
      'select[aria-label="task.detail.recurrence"]',
    ) as HTMLSelectElement;
    expect(repeat).not.toBeNull();
    await act(() => {
      repeat.value = "weekly";
      repeat.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => trigger.click());
    expect(onChange).toHaveBeenLastCalledWith({
      ...schedule,
      recurrence: { rule: "weekly", strategy: "fluid" },
    });

    await act(() => trigger.click());
    const clear = document.querySelector(
      'button[aria-label="task.detail.clearRecurrence"]',
    ) as HTMLButtonElement;
    expect(clear).not.toBeNull();
    await act(() => clear.click());
    await act(() => trigger.click());
    expect(onChange).toHaveBeenLastCalledWith({
      ...schedule,
      recurrence: null,
    });
  },
);
