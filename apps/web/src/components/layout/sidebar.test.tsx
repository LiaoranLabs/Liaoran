import type { Project, Section, Task } from "@liaoran/shared";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { Sidebar } from "./sidebar";

const mockState = vi.hoisted(() => ({
  projects: [] as Project[],
  tasks: [] as Task[],
  sectionsByProject: {} as Record<string, Section[]>,
}));

vi.mock("@/components/projects/project-create-dialog", () => ({
  ProjectCreateDialog: () => null,
}));

vi.mock("@/components/projects/project-file-tree", () => ({
  ProjectFileTree: () => null,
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
    openTaskDetail: () => void;
  }) => unknown) =>
    selector({
      sidebarOpen: true,
      openCommand: vi.fn(),
      openQuickAdd: vi.fn(),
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

function renderSidebar() {
  render(
    <MemoryRouter initialEntries={["/projects/project-1"]}>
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

  it("does not flag projects that have no next task", () => {
    mockState.tasks = [
      makeTask({ id: "waiting-task", status: "waiting", sectionId: null }),
    ];

    renderSidebar();

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});
