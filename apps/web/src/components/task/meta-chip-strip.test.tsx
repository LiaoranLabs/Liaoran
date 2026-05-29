import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MetaChipStrip } from "./meta-chip-strip";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    locale: "en",
    t: (key: string) =>
      ({
        "calendar.monthPicker.next": "Next month",
        "calendar.monthPicker.previous": "Previous month",
        "common.today": "Today",
        "mobile.date.time": "Time",
        "task.detail.clearRecurrence": "Clear repeat",
        "task.detail.clearTime": "Clear time",
        "task.detail.none": "None",
        "task.detail.recurrence": "Repeat",
        "task.detail.recurrence.daily": "Daily",
        "task.detail.recurrence.monthly": "Monthly",
        "task.detail.recurrence.weekly": "Weekly",
        "task.detail.recurrence.yearly": "Yearly",
        "task.detail.waitingClear": "Clear",
      })[key] ?? key,
  }),
}));

vi.mock("@/components/task-labels-editor", () => ({
  TaskLabelsEditor: () => null,
}));

describe("MetaChipStrip", () => {
  function renderStrip(overrides = {}) {
    const props = {
      projects: [],
      dueDate: new Date(2026, 4, 10, 23, 59, 59, 999),
      onDueDateChange: vi.fn(),
      recurrence: "weekly" as const,
      onRecurrenceChange: vi.fn(),
      projectId: null,
      onProjectChange: vi.fn(),
      priority: null,
      onPriorityChange: vi.fn(),
      energyLevel: null,
      onEnergyChange: vi.fn(),
      labelNames: [],
      onLabelNamesChange: vi.fn(),
      contexts: [],
      onContextsChange: vi.fn(),
      ...overrides,
    };
    render(<MetaChipStrip {...props} />);
    return props;
  }

  it("clears recurrence when the due-date chip clear action clears the date", () => {
    const props = renderStrip();

    fireEvent.click(screen.getAllByRole("button", { name: "Clear" })[0]);

    expect(props.onDueDateChange).toHaveBeenCalledWith(null);
    expect(props.onRecurrenceChange).toHaveBeenCalledWith(null);
  });

  it("clears recurrence when the date picker clear action clears the date", () => {
    const props = renderStrip();

    fireEvent.click(screen.getByRole("button", { name: /May 10/ }));
    const clearButtons = screen.getAllByRole("button", { name: "Clear" });
    fireEvent.click(clearButtons[clearButtons.length - 1]);

    expect(props.onDueDateChange).toHaveBeenCalledWith(null);
    expect(props.onRecurrenceChange).toHaveBeenCalledWith(null);
  });
});
