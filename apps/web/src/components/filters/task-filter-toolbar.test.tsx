import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TaskFilterToolbar } from "./task-filter-toolbar";
import { EMPTY_USER_FILTER_STATE } from "@/lib/task-filters";
import { DEFAULT_OPEN_STATUSES } from "@/hooks/use-task-filters";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const baseProps = {
  user: { ...EMPTY_USER_FILTER_STATE, statuses: DEFAULT_OPEN_STATUSES },
  setSearch: vi.fn(),
  setStatuses: vi.fn(),
  setPriorities: vi.fn(),
  setProjectIds: vi.fn(),
  isFiltered: false,
  onClearAll: vi.fn(),
  projects: [{ id: "p1", name: "Project One" }],
};

describe("TaskFilterToolbar", () => {
  it("renders all four controls by default", () => {
    render(<TaskFilterToolbar {...baseProps} />);
    expect(screen.getByPlaceholderText("filters.searchPlaceholder")).toBeInTheDocument();
    // Three multi-check buttons (Status, Priority, Project) — assert by summary text.
    expect(screen.getByText("filters.statusDefault")).toBeInTheDocument();
    expect(screen.getByText("filters.priorityAll")).toBeInTheDocument();
    expect(screen.getByText("filters.projectAll")).toBeInTheDocument();
  });

  it("hides axes named in hiddenAxes", () => {
    render(<TaskFilterToolbar {...baseProps} hiddenAxes={["project", "status"]} />);
    expect(screen.queryByText("filters.statusDefault")).not.toBeInTheDocument();
    expect(screen.queryByText("filters.projectAll")).not.toBeInTheDocument();
    expect(screen.getByText("filters.priorityAll")).toBeInTheDocument();
  });

  it("calls setSearch on input change", () => {
    const setSearch = vi.fn();
    render(<TaskFilterToolbar {...baseProps} setSearch={setSearch} />);
    fireEvent.change(screen.getByPlaceholderText("filters.searchPlaceholder"), {
      target: { value: "abc" },
    });
    expect(setSearch).toHaveBeenCalledWith("abc");
  });

  it("renders Clear button only when isFiltered is true", () => {
    const { rerender } = render(<TaskFilterToolbar {...baseProps} isFiltered={false} />);
    expect(screen.queryByText("filters.clearAll")).not.toBeInTheDocument();
    rerender(<TaskFilterToolbar {...baseProps} isFiltered={true} />);
    expect(screen.getByText("filters.clearAll")).toBeInTheDocument();
  });
});
