import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { InlineCalendar } from "./inline-calendar";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    locale: "zh-CN",
    t: (key: string) =>
      ({
        "calendar.monthPicker.previous": "上个月",
        "calendar.monthPicker.next": "下个月",
        "common.today": "今天",
        "mobile.date.time": "时间",
        "task.detail.clearRecurrence": "清除重复",
        "task.detail.clearTime": "清除时间",
        "task.detail.none": "无",
        "task.detail.recurrence": "重复",
        "task.detail.recurrence.daily": "每天",
        "task.detail.recurrence.monthly": "每月",
        "task.detail.recurrence.weekly": "每周",
        "task.detail.recurrence.yearly": "每年",
        "task.detail.waitingClear": "清除",
      })[key] ?? key,
  }),
}));

describe("InlineCalendar", () => {
  it("localizes the calendar chrome with the requested locale and labels", () => {
    render(
      <InlineCalendar
        value={new Date(2026, 4, 30, 23, 59, 59, 999)}
        onChange={vi.fn()}
        onRecurrenceChange={vi.fn()}
      />,
    );

    expect(screen.getByText("2026年5月")).toBeInTheDocument();
    expect(screen.getByText("周日")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2026年5月30日" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "上个月" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下个月" })).toBeInTheDocument();
    expect(screen.getByText("时间")).toBeInTheDocument();
    expect(screen.getByText("重复")).toBeInTheDocument();
    expect(screen.getAllByText("无")).toHaveLength(2);

    expect(screen.queryByText("May 2026")).not.toBeInTheDocument();
    expect(screen.queryByText("Su")).not.toBeInTheDocument();
    expect(screen.queryByText("Time")).not.toBeInTheDocument();
    expect(screen.queryByText("Repeat")).not.toBeInTheDocument();
  });
});
