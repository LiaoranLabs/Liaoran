import { fireEvent, render, screen } from "@testing-library/react";
import { Tag } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_OPEN_STATUSES } from "@/hooks/use-task-filters";
import { EMPTY_USER_FILTER_STATE } from "@/lib/task-filters";
import { TaskFilterPanel } from "./task-filter-panel";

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

describe("TaskFilterPanel", () => {
  it("renders reusable toolbar and chip rows", () => {
    render(
      <TaskFilterPanel
        {...baseProps}
        chipRows={[
          {
            id: "labels",
            title: "Labels",
            emptyLabel: "Any label",
            emptyActive: true,
            onEmptyClick: vi.fn(),
            items: [
              {
                id: "bbb",
                label: "BBB",
                count: 2,
                icon: Tag,
                active: false,
                onClick: vi.fn(),
              },
            ],
          },
        ]}
      />,
    );

    expect(screen.getByPlaceholderText("filters.searchPlaceholder")).toBeInTheDocument();
    expect(screen.getByText("Labels")).toBeInTheDocument();
    expect(screen.getByText("Any label")).toBeInTheDocument();
    expect(screen.getByText("BBB")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("routes chip and edit clicks to row callbacks", () => {
    const onChip = vi.fn();
    const onEdit = vi.fn();
    render(
      <TaskFilterPanel
        {...baseProps}
        chipRows={[
          {
            id: "labels",
            title: "Labels",
            items: [
              {
                id: "bbb",
                label: "BBB",
                icon: Tag,
                onClick: onChip,
                editLabel: "Rename",
                onEdit,
              },
            ],
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByText("BBB"));
    fireEvent.click(screen.getByLabelText("Rename"));

    expect(onChip).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});
