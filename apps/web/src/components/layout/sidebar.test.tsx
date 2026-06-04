import type { Project, Section, Task } from "@liaoran/shared";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { Sidebar } from "./sidebar";

const mockState = vi.hoisted(() => ({
  projects: [] as Project[],
  tasks: [] as Task[],
  sectionsByProject: {} as Record<string, Section[]>,
  filesByProject: {} as Record<string, unknown[]>,
}));

vi.mock("@/components/projects/project-create-dialog", () => ({
  ProjectCreateDialog: () => null,
}));

vi.mock("@/components/projects/project-file-tree", () => ({
  ProjectFileTree: () => <div data-testid="project-files-tree">sidebar.files</div>,
}));

vi.mock("@/components/settings/agent-form-dialog", () => ({
  AgentFormDialog: () => null,
}));

vi.mock("@/components/task-create-dialog", () => ({
  TaskCreateDialog: () => null,
}));

vi.mock("@/hooks/use-agents", () => ({
  useAgents: () => ({ data: [] }),
  useStartAgentChat: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/hooks/use-clarify", () => ({
  useClarifyReviewCount: () => ({ data: 0 }),
}));

vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({ data: mockState.projects }),
}));

vi.mock("@/hooks/use-project-files", () => ({
  useProjectFiles: (projectId: string | null | undefined) => ({
    data: {
      dir: "/",
      entries: projectId ? (mockState.filesByProject[projectId] ?? []) : [],
    },
    isLoading: false,
    isError: false,
  }),
}));

vi.mock("@/hooks/use-sections", () => ({
  useSections: (projectId: string) => ({
    data: mockState.sectionsByProject[projectId] ?? [],
  }),
}));

vi.mock("@/hooks/use-tasks", () => ({
  useTasks: () => ({ data: mockState.tasks }),
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock("@/stores/ui", () => ({
  useUiStore: (selector: (state: {
    sidebarOpen: boolean;
    openCommand: () => void;
    openQuickAdd: () => void;
    openShortcuts: () => void;
    openTaskDetail: () => void;
  }) => unknown) =>
    selector({
      sidebarOpen: true,
      openCommand: vi.fn(),
      openQuickAdd: vi.fn(),
      openShortcuts: vi.fn(),
      openTaskDetail: vi.fn(),
    }),
}));

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: "project-1",
    name: "Project One",
    description: null,
    status: "active",
    supportNotes: null,
    isSequential: null,
    isFocused: null,
    orderNum: 1,
    archivedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makeSection(overrides: Partial<Section> = {}): Section {
  return {
    id: "section-1",
    projectId: "project-1",
    title: "Planned",
    description: null,
    orderNum: 1,
    isCollapsed: false,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Task",
    status: "next",
    priority: null,
    projectId: "project-1",
    sectionId: "section-1",
    contexts: null,
    labels: [],
    dueDate: null,
    assigneeId: null,
    blockerReason: null,
    blocks: null,
    blockedBy: null,
    energy: null,
    clarifyLastRunId: null,
    clarifyLastTouchedAt: null,
    clarifyReviewedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

function renderSidebar(initialEntry = "/projects/project-1") {
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/projects/:projectId" element={<Sidebar />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Sidebar project sections", () => {
  beforeEach(() => {
    mockState.projects = [makeProject()];
    mockState.sectionsByProject = { "project-1": [makeSection()] };
    mockState.tasks = [];
    mockState.filesByProject = {};
  });

  it("hides the unsorted project section link when no project tasks are unsorted", () => {
    mockState.tasks = [
      makeTask({ id: "sectioned-task", sectionId: "section-1" }),
    ];

    renderSidebar();

    expect(
      screen.queryByRole("link", { name: /kanban\.unsorted/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Planned/ })).toBeInTheDocument();
  });

  it("shows the unsorted project section link when a project task is unsorted", () => {
    mockState.tasks = [makeTask({ id: "unsorted-task", sectionId: null })];

    renderSidebar();

    expect(
      screen.getByRole("link", { name: /kanban\.unsorted/ }),
    ).toBeInTheDocument();
  });

  it("keeps the project tree expanded when navigating from a section to the project root", () => {
    mockState.tasks = [
      makeTask({ id: "sectioned-task", sectionId: "section-1" }),
    ];

    renderSidebar("/projects/project-1?view=list&section=section-1");

    expect(screen.getByRole("link", { name: /Planned/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: /Project One/ }));

    expect(screen.getByRole("link", { name: /Planned/ })).toBeInTheDocument();
  });

  it("does not flag projects that have no next task", () => {
    mockState.tasks = [
      makeTask({ id: "waiting-task", status: "waiting", sectionId: null }),
    ];

    renderSidebar();

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("hides the project files tree when the current project has no files", () => {
    mockState.filesByProject = { "project-1": [] };

    renderSidebar();

    expect(screen.queryByTestId("project-files-tree")).not.toBeInTheDocument();
    expect(screen.queryByText("sidebar.files")).not.toBeInTheDocument();
  });

  it("shows the project files tree when the current project has files", () => {
    mockState.filesByProject = {
      "project-1": [
        {
          path: "/notes.md",
          name: "notes.md",
          type: "file",
          mimeType: "text/markdown",
          size: 12,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
    };

    renderSidebar();

    expect(screen.getByTestId("project-files-tree")).toBeInTheDocument();
    expect(screen.getByText("sidebar.files")).toBeInTheDocument();
  });

  it("renders only the search shortcut keycap in the sidebar", () => {
    renderSidebar();

    const searchButton = screen.getByRole("button", {
      name: /sidebar\.search/,
    });
    expect(within(searchButton).getByText("/")).toBeInTheDocument();
    expect(
      Array.from(document.querySelectorAll("kbd")).map((keycap) =>
        keycap.textContent?.trim(),
      ),
    ).toEqual(["/"]);
  });
});
