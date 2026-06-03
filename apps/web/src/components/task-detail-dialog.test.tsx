import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommentWithAuthor, Task } from "@liaoran/shared";

const uiStoreMock = vi.hoisted(() => {
  const state = {
    taskDetailId: null as string | null,
    closeTaskDetail: vi.fn(),
    openAgentTerminal: vi.fn(),
  };
  state.closeTaskDetail.mockImplementation(() => {
    state.taskDetailId = null;
  });
  return { state };
});

const taskHooksMock = vi.hoisted(() => ({
  taskOverrides: {} as Partial<Task>,
}));

const commentsHooksMock = vi.hoisted(() => ({
  comments: [] as CommentWithAuthor[],
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("@/stores/ui", () => ({
  useUiStore: (selector: (s: typeof uiStoreMock.state) => unknown) =>
    selector(uiStoreMock.state),
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({
    open,
    onOpenChange,
    onOpenChangeComplete,
    children,
  }: {
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    onOpenChangeComplete?: (open: boolean) => void;
    children: React.ReactNode;
  }) => (
    <div data-open={open ? "true" : "false"} data-testid="dialog-root">
      <button type="button" onClick={() => onOpenChange?.(false)}>
        mock close
      </button>
      <button type="button" onClick={() => onOpenChangeComplete?.(false)}>
        mock close complete
      </button>
      {children}
    </div>
  ),
  DialogContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="dialog-content">{children}</div>
  ),
  DialogTitle: ({ children }: { children: React.ReactNode }) => (
    <h2>{children}</h2>
  ),
}));

const ackMutate = vi.fn();
vi.mock("@/hooks/use-clarify", () => ({
  useAckClarifyReview: () => ({ mutate: ackMutate }),
  useClarify: () => ({
    data: {
      id: "run-1",
      clarifySummary: {
        touchedTasks: [{ taskId: "t1", fields: ["status", "projectId"] }],
      },
    },
  }),
}));

// task-detail-dialog imports many other hooks at module load. Mock them
// stub-style so the import succeeds; the regression test only renders
// TaskLiaoranBanner, which uses only the mocks above.
vi.mock("@/hooks/use-tasks", () => ({
  useTask: (taskId: string | null | undefined) => ({
    data: taskId
      ? {
          id: taskId,
          title: taskId === "t1" ? "Reply to investor" : "Other task",
          description: null,
          status: "next",
          priority: null,
          projectId: null,
          sectionId: null,
          contexts: null,
          labels: [],
          dueDate: null,
          assigneeId: null,
          blockerReason: null,
          blocks: null,
          blockedBy: null,
          energyLevel: null,
          clarifyLastRunId: null,
          clarifyLastTouchedAt: null,
          clarifyReviewedAt: null,
          createdAt: new Date("2026-05-01T00:00:00Z"),
          updatedAt: new Date("2026-05-01T00:00:00Z"),
          ...taskHooksMock.taskOverrides,
        }
      : undefined,
    isLoading: false,
  }),
  useUpdateTask: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
  useDeleteTask: () => ({ mutate: vi.fn() }),
  useArchiveTask: () => ({ mutate: vi.fn() }),
  useCaptureTask: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAskAI: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useClarifyHistoryForTask: () => ({ data: [] }),
  useDeleteTaskAttachment: () => ({ mutate: vi.fn(), isPending: false }),
  useUploadTaskAttachments: () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}));
vi.mock("@/hooks/use-agents", () => ({
  useAgentTasks: () => ({ data: [] }),
  useAgents: () => ({ data: [] }),
  useCreateAgent: () => ({ mutateAsync: vi.fn() }),
  useRunAgent: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useUpdateAgent: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/use-comments", () => ({
  useComments: () => ({ data: commentsHooksMock.comments }),
  useCreateComment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteComment: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/use-personas", () => ({
  usePersonas: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-sections", () => ({
  useSections: () => ({ data: [] }),
}));
vi.mock("./task-state-row", () => ({
  BlockerBanner: () => null,
  TaskStateRow: () => null,
}));
vi.mock("@/components/task-dependencies", () => ({
  TaskDependencies: () => null,
}));
vi.mock("@/components/task-labels-editor", () => ({
  TaskLabelsEditor: () => null,
}));
vi.mock("@/components/settings/agent-form-dialog", () => ({
  AgentFormDialog: () => null,
}));
vi.mock("@/components/ui/markdown-viewer", () => ({
  MarkdownViewer: ({ content }: { content: string }) => (
    <div data-testid="markdown-viewer">{content}</div>
  ),
}));

import { TaskDetailDialog, TaskLiaoranBanner } from "./task-detail-dialog";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    title: "Reply to investor",
    status: "next",
    priority: null,
    projectId: null,
    sectionId: null,
    contexts: null,
    labels: [],
    dueDate: null,
    assigneeId: null,
    blockerReason: null,
    blocks: null,
    blockedBy: null,
    energyLevel: null,
    clarifyLastRunId: null,
    clarifyLastTouchedAt: null,
    clarifyReviewedAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

function makeComment(
  overrides: Partial<CommentWithAuthor> = {},
): CommentWithAuthor {
  return {
    id: "c1",
    taskId: "t1",
    userId: "u1",
    agentTaskId: null,
    text: "Plain comment.",
    createdAt: new Date("2026-05-02T00:00:00Z"),
    updatedAt: new Date("2026-05-02T00:00:00Z"),
    author: {
      id: "u1",
      name: "Alice",
      avatarUrl: null,
      isBot: false,
    },
    ...overrides,
  };
}

beforeEach(() => {
  uiStoreMock.state.taskDetailId = null;
  uiStoreMock.state.closeTaskDetail.mockClear();
  uiStoreMock.state.openAgentTerminal.mockClear();
  taskHooksMock.taskOverrides = {};
  commentsHooksMock.comments = [];
  ackMutate.mockClear();
});

describe("TaskDetailDialog", () => {
  it("keeps the last task body mounted while the dialog is closing", () => {
    uiStoreMock.state.taskDetailId = "t1";
    const { rerender } = render(<TaskDetailDialog />);

    expect(screen.getAllByText("Reply to investor").length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByText("mock close")[0]);
    rerender(<TaskDetailDialog />);

    expect(screen.getAllByTestId("dialog-root")[0]).toHaveAttribute(
      "data-open",
      "false",
    );
    expect(screen.queryAllByText("Reply to investor").length).toBeGreaterThan(
      0,
    );
  });

  it("renders plain task descriptions as text instead of markdown", () => {
    uiStoreMock.state.taskDetailId = "t1";
    taskHooksMock.taskOverrides = {
      description: "Plain project context without markdown.",
    };

    render(<TaskDetailDialog />);

    expect(
      screen.getByText("Plain project context without markdown."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("markdown-viewer")).not.toBeInTheDocument();
  });

  it("renders markdown task descriptions through MarkdownViewer", () => {
    uiStoreMock.state.taskDetailId = "t1";
    taskHooksMock.taskOverrides = {
      description: "- Check web\n- Check mobile",
    };

    render(<TaskDetailDialog />);

    expect(screen.getByTestId("markdown-viewer")).toHaveTextContent(
      "Check web",
    );
  });

  it("renders plain comments as text instead of markdown", () => {
    uiStoreMock.state.taskDetailId = "t1";
    commentsHooksMock.comments = [
      makeComment({ text: "Plain comment without markdown." }),
    ];

    render(<TaskDetailDialog />);

    expect(
      screen.getByText("Plain comment without markdown."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("markdown-viewer")).not.toBeInTheDocument();
  });

  it("renders markdown comments through MarkdownViewer", () => {
    uiStoreMock.state.taskDetailId = "t1";
    commentsHooksMock.comments = [
      makeComment({ text: "- Discuss\n- Ship" }),
    ];

    render(<TaskDetailDialog />);

    expect(screen.getByTestId("markdown-viewer")).toHaveTextContent("Discuss");
  });
});

/**
 * Regression suite for TaskLiaoranBanner after the /plan-eng-review DRY
 * refactor. The banner must show when Liaoran touched the task and
 * the user has not reviewed it, hide otherwise. Behavior must match
 * isAwaitingReviewTask exactly.
 */
describe("TaskLiaoranBanner — show/hide", () => {
  it("hides when the task has no Liaoran activity", () => {
    const { container } = render(<TaskLiaoranBanner task={makeTask()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows when Liaoran touched the task and the user has not reviewed it", () => {
    const task = makeTask({
      clarifyLastRunId: "run-1",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
      clarifyReviewedAt: null,
    });
    render(<TaskLiaoranBanner task={task} />);
    expect(screen.getByText("task.detail.liaoran.viewRun")).toBeInTheDocument();
  });

  it("shows when Liaoran touched the task AFTER the user's last review", () => {
    const task = makeTask({
      clarifyLastRunId: "run-1",
      clarifyLastTouchedAt: new Date("2026-05-04T10:00:00Z"),
      clarifyReviewedAt: new Date("2026-05-04T09:00:00Z"),
    });
    render(<TaskLiaoranBanner task={task} />);
    expect(screen.getByText("task.detail.liaoran.viewRun")).toBeInTheDocument();
  });

  it("hides when the user has already reviewed the latest Liaoran touch", () => {
    const task = makeTask({
      clarifyLastRunId: "run-1",
      clarifyLastTouchedAt: new Date("2026-05-04T08:00:00Z"),
      clarifyReviewedAt: new Date("2026-05-04T09:00:00Z"),
    });
    const { container } = render(<TaskLiaoranBanner task={task} />);
    expect(container).toBeEmptyDOMElement();
  });
});
