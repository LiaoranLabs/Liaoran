import type { Project, Task } from "@liaoran/shared";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { CommandPalette } from "./command-palette";

const mockState = vi.hoisted(() => ({
  tasks: [] as Task[],
  projects: [] as Project[],
  ui: {
    commandOpen: true,
    openCommand: vi.fn(),
    closeCommand: vi.fn(),
    openTaskDetail: vi.fn(),
    openQuickAdd: vi.fn(),
    openShortcuts: vi.fn(),
  },
}));

const translations: Record<string, string> = {
  "command.placeholder": "Search",
  "command.empty": "No matches.",
  "command.section.actions": "Actions",
  "command.section.navigate": "Navigate",
  "command.section.tasks": "Tasks",
  "command.section.projects": "Projects",
  "command.goto.inbox": "Inbox",
  "command.goto.today": "Today",
  "command.goto.nextActions": "Next Actions",
  "command.goto.waiting": "Waiting",
  "command.goto.scheduled": "Scheduled",
  "command.goto.projects": "Projects",
  "command.goto.someday": "Someday / Maybe",
  "command.goto.settings": "Settings",
  "quickAdd.button": "New Task",
  "shortcuts.title": "Keyboard Shortcuts",
};

vi.mock("@/hooks/use-tasks", () => ({
  useTasks: () => ({ data: mockState.tasks }),
}));

vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({ data: mockState.projects }),
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => translations[key] ?? key,
  }),
}));

vi.mock("@/stores/ui", () => ({
  useUiStore: (selector: (state: typeof mockState.ui) => unknown) =>
    selector(mockState.ui),
}));

function renderPalette() {
  render(
    <MemoryRouter>
      <CommandPalette />
    </MemoryRouter>,
  );
}

function expectCommandKey(label: string, key: string) {
  const row = screen.getByRole("option", { name: new RegExp(label, "i") });
  expect(within(row).getByText(key)).toBeInTheDocument();
}

describe("CommandPalette shortcuts", () => {
  beforeEach(() => {
    mockState.tasks = [];
    mockState.projects = [];
    vi.clearAllMocks();
  });

  it("shows action shortcuts in the expanded search menu", () => {
    renderPalette();

    expect(screen.getByText("Actions")).toBeInTheDocument();
    expectCommandKey("New Task", "n");
    expect(screen.getByRole("option", { name: /Settings/i })).toBeInTheDocument();
    expectCommandKey("Keyboard Shortcuts", "?");
  });

  it("shows navigation shortcuts in the expanded search menu", () => {
    renderPalette();

    expect(screen.getByText("Navigate")).toBeInTheDocument();
    expectCommandKey("Inbox", "i");
    expectCommandKey("Today", "f");
    expectCommandKey("Next Actions", "x");
    expectCommandKey("Waiting", "w");
    expectCommandKey("Scheduled", "d");
    expectCommandKey("Projects", "p");
    expectCommandKey("Someday / Maybe", "s");
    expect(screen.queryByRole("option", { name: /Notes/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /Weekly Review/i }),
    ).not.toBeInTheDocument();
  });
});
