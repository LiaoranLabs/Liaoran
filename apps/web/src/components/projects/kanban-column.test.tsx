import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Section } from "@liaoran/shared";
import { KanbanColumn } from "./kanban-column";

const mocks = vi.hoisted(() => ({
  mutateSection: vi.fn(),
  createTask: vi.fn(),
  ensureLabel: vi.fn(),
  attachLabelToTask: vi.fn(),
}));
const { mutateSection, createTask, ensureLabel, attachLabelToTask } = mocks;

vi.mock("@dnd-kit/react", () => ({
  useDroppable: () => ({ ref: vi.fn(), isDropTarget: false }),
}));

vi.mock("@dnd-kit/react/sortable", () => ({
  useSortable: () => ({ ref: vi.fn(), isDragging: false }),
}));

// ./dnd transitively imports @dnd-kit/dom which references ResizeObserver
// at module-load time; jsdom doesn't ship one. Stub the module so the
// import succeeds without dragging in the dom plugin.
vi.mock("./dnd", () => ({
  SECTION_GROUP: "kanban-sections",
  SORTABLE_PLUGINS: [],
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("@/hooks/use-tasks", () => ({
  useCreateTask: () => ({ mutateAsync: mocks.createTask, isPending: false }),
}));

vi.mock("@/hooks/use-sections", () => ({
  useArchiveSection: () => ({ mutate: vi.fn(), isPending: false }),
  useUnarchiveSection: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateSection: () => ({
    mutateAsync: mocks.mutateSection,
    isPending: false,
  }),
}));

vi.mock("@/hooks/use-auto-liaoran", () => ({
  useAutoLiaoran: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock("@/lib/task-labels", () => ({
  ensureLabel: mocks.ensureLabel,
  attachLabelToTask: mocks.attachLabelToTask,
}));

function makeSection(overrides: Partial<Section> = {}): Section {
  return {
    id: "section-1",
    projectId: "project-1",
    title: "Old name",
    description: null,
    orderNum: 1,
    isCollapsed: false,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function renderColumn(section = makeSection()) {
  render(
    <KanbanColumn
      column={{
        id: `col:${section.id}`,
        title: section.title,
        section,
        tasks: [],
        taskOrderScope: "project:project-1:kanban:section-1",
        createTaskOrderNum: 98304,
      }}
      index={0}
      projectId="project-1"
    />,
  );
}

describe("KanbanColumn section rename", () => {
  beforeEach(() => {
    mutateSection.mockReset();
    createTask.mockReset();
    ensureLabel.mockReset();
    attachLabelToTask.mockReset();
  });

  it("persists a renamed section through the update-section mutation", async () => {
    mutateSection.mockResolvedValueOnce(makeSection({ title: "New name" }));

    renderColumn();

    fireEvent.click(screen.getByTitle("kanban.renameSection"));
    fireEvent.change(screen.getByDisplayValue("Old name"), {
      target: { value: "New name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      expect(mutateSection).toHaveBeenCalledWith({
        sectionId: "section-1",
        projectId: "project-1",
        title: "New name",
      });
    });
  });

  it("shows the API error when a rename fails", async () => {
    mutateSection.mockRejectedValueOnce(new Error("Section is gone"));

    renderColumn();

    fireEvent.click(screen.getByTitle("kanban.renameSection"));
    fireEvent.change(screen.getByDisplayValue("Old name"), {
      target: { value: "New name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));

    expect(await screen.findByText("Section is gone")).toBeInTheDocument();
  });

  it("creates new tasks at the column append order", async () => {
    createTask.mockResolvedValueOnce({ id: "task-1" });

    renderColumn();

    fireEvent.click(screen.getByRole("button", { name: "kanban.addTask" }));
    fireEvent.change(screen.getByPlaceholderText("kanban.newTaskPlaceholder"), {
      target: { value: "New task" },
    });
    fireEvent.click(screen.getByRole("button", { name: "kanban.addTask" }));

    await waitFor(() => {
      expect(createTask).toHaveBeenCalledWith({
        title: "New task",
        status: "next",
        projectId: "project-1",
        sectionId: "section-1",
        orderNums: {
          "project:project-1:kanban:section-1": 98304,
        },
      });
    });
  });

  it("parses inline task input before creating a kanban task", async () => {
    createTask.mockResolvedValueOnce({ id: "task-1" });
    ensureLabel.mockResolvedValueOnce({ name: "release" });

    renderColumn();

    fireEvent.click(screen.getByRole("button", { name: "kanban.addTask" }));
    fireEvent.change(screen.getByPlaceholderText("kanban.newTaskPlaceholder"), {
      target: { value: "Ship tomorrow #release @computer p1 every week" },
    });
    fireEvent.click(screen.getByRole("button", { name: "kanban.addTask" }));

    await waitFor(() => {
      expect(createTask).toHaveBeenCalledWith({
        title: "Ship tomorrow",
        status: "next",
        projectId: "project-1",
        sectionId: "section-1",
        priority: "urgent",
        dueDate: expect.any(Date),
        contexts: ["computer"],
        recurrence: { rule: "weekly", strategy: "fluid" },
        orderNums: {
          "project:project-1:kanban:section-1": 98304,
        },
      });
    });
    await waitFor(() => {
      expect(ensureLabel).toHaveBeenCalledWith("release", "label");
      expect(attachLabelToTask).toHaveBeenCalledWith("task-1", "release");
    });
  });

  it("uses an archive icon for the archive section action", () => {
    renderColumn();

    const archiveButton = screen.getByTitle("kanban.archiveSection");

    expect(archiveButton.querySelector(".lucide-archive")).toBeInTheDocument();
    expect(archiveButton.querySelector(".lucide-trash2")).not.toBeInTheDocument();
  });
});
