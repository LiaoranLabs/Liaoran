import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DateField } from "./meta-field";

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
        "task.detail.dueDate": "Due",
        "task.detail.none": "None",
        "task.detail.recurrence": "Repeat",
        "task.detail.recurrence.daily": "Daily",
        "task.detail.recurrence.monthly": "Monthly",
        "task.detail.recurrence.weekly": "Weekly",
        "task.detail.recurrence.yearly": "Yearly",
        "task.detail.scheduleFor": "Schedule for",
        "task.detail.waitingClear": "Clear",
      })[key] ?? key,
  }),
}));

describe("DateField", () => {
  it("clears recurrence when the date picker clear action clears the date", () => {
    const onChange = vi.fn();
    const onRecurrenceChange = vi.fn();

    render(
      <DateField
        labelKey="task.detail.dueDate"
        value={new Date(2026, 4, 10, 23, 59, 59, 999)}
        onChange={onChange}
        recurrence="weekly"
        onRecurrenceChange={onRecurrenceChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /May 10/ }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(onChange).toHaveBeenCalledWith(null);
    expect(onRecurrenceChange).toHaveBeenCalledWith(null);
  });
});
