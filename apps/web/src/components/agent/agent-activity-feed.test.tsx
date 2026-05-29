import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AgentActivityItem } from "@liaoran/shared/agent/activity";
import { I18nProvider } from "@/lib/i18n";
import {
  ActivityTimelineRow,
  AgentTaskLogFeed,
} from "./agent-task-log-feed";

const hookState = vi.hoisted(() => ({
  messages: [] as Array<{
    id: string;
    role: "assistant";
    parts: Array<{ type: "text"; text: string }>;
    metadata?: { createdAt?: string };
  }>,
}));

vi.mock("@/hooks/use-agent-task-chat", () => ({
  useAgentTaskChat: () => ({
    messages: hookState.messages,
    isStreaming: false,
    sendMessage: vi.fn(),
    stop: vi.fn(),
  }),
}));

vi.mock("@/hooks/use-agents", () => ({
  useAgentTaskDetail: () => ({
    data: {
      agentName: "Liaoran",
      status: "completed",
      taskId: "task-1",
      workspaceProjectId: null,
      workspaceProjectName: null,
    },
  }),
  useStopAgentTask: () => ({
    isPending: false,
    mutate: vi.fn(),
  }),
}));

function activity(overrides: Partial<AgentActivityItem>): AgentActivityItem {
  return {
    key: "activity:test",
    kind: "task-action",
    tone: "success",
    title: "Updated task details",
    description: "Status changed to Next.",
    timestamp: "2026-05-27T00:00:00.000Z",
    isExpandable: true,
    entries: [
      {
        type: "tool",
        key: "tool:update",
        workspaceBinding: { projectId: null, projectName: null },
        call: {
          step: 1,
          type: "tool_call",
          toolName: "task_update",
          args: { status: "next" },
          timestamp: "2026-05-27T00:00:00.000Z",
        },
        result: {
          step: 1,
          type: "tool_result",
          toolName: "task_update",
          result: "Task updated",
          timestamp: "2026-05-27T00:00:01.000Z",
        },
      },
    ],
    ...overrides,
  };
}

function terminalPromptMatcher(_text: string, element: Element | null): boolean {
  return isSmallestTextContentMatch(
    /\$\s*(?:$|\b(?:Update task|read|grep|List projects)\b)/,
    element,
  );
}

function textContentMatcher(pattern: RegExp) {
  return (_text: string, element: Element | null): boolean =>
    isSmallestTextContentMatch(pattern, element);
}

function isSmallestTextContentMatch(
  pattern: RegExp,
  element: Element | null,
): boolean {
  if (!element || !pattern.test(element.textContent ?? "")) return false;

  return Array.from(element.children).every(
    (child) => !pattern.test(child.textContent ?? ""),
  );
}

const rawStatusArgMatcher = textContentMatcher(
  /["']?status["']?\s*[:=]\s*["']?next["']?/i,
);
const rawPathArgMatcher = textContentMatcher(
  /["']?path["']?\s*[:=]\s*["']?\/tmp\/task\.md["']?/,
);
const rawQueryArgMatcher = textContentMatcher(
  /["']?query["']?\s*[:=]\s*["']?deadline["']?/i,
);

function renderActivityRow(activityItem: AgentActivityItem) {
  return render(
    <I18nProvider>
      <ActivityTimelineRow activity={activityItem} />
    </I18nProvider>,
  );
}

describe("ActivityTimelineRow", () => {
  it("shows an ordinary activity row without terminal prompt or raw output by default", () => {
    renderActivityRow(activity({}));

    expect(screen.getByText("Updated task details")).toBeInTheDocument();
    expect(screen.getByText("Status changed to Next.")).toBeInTheDocument();
    expect(screen.queryByText(terminalPromptMatcher)).not.toBeInTheDocument();
    expect(screen.queryByText(/\btask_update\b/)).not.toBeInTheDocument();
    expect(screen.queryByText(rawStatusArgMatcher)).not.toBeInTheDocument();
    expect(screen.queryByText(/Task updated/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /details/i }),
    ).toBeInTheDocument();
  });

  it("reveals formatted tool details after expansion", () => {
    renderActivityRow(activity({}));

    fireEvent.click(screen.getByRole("button", { name: /details/i }));

    expect(screen.getAllByText(terminalPromptMatcher).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Update task · Status: next/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(rawStatusArgMatcher).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Task updated/).length).toBeGreaterThan(0);
  });

  it("does not duplicate the raw projects_list id in an expanded tool command", () => {
    renderActivityRow(
      activity({
        kind: "context",
        tone: "neutral",
        title: "Reviewed related context",
        description: "Checked 1 source.",
        entries: [
          {
            type: "tool",
            key: "tool:projects",
            workspaceBinding: { projectId: null, projectName: null },
            call: {
              step: 1,
              type: "tool_call",
              toolName: "projects_list",
              args: {},
              timestamp: "2026-05-27T00:00:00.000Z",
            },
            result: {
              step: 1,
              type: "tool_result",
              toolName: "projects_list",
              result: "# Projects\n- active project",
              timestamp: "2026-05-27T00:00:01.000Z",
            },
          },
        ],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /details/i }));

    expect(screen.getByText(textContentMatcher(/\$\s*List projects\b/))).toBeInTheDocument();
    expect(
      screen.queryByText(textContentMatcher(/\$\s*projects_list\s+List projects\b/)),
    ).not.toBeInTheDocument();
  });

  it("shows grouped context rows as one expandable activity", () => {
    renderActivityRow(
      activity({
        kind: "context",
        tone: "neutral",
        title: "Reviewed related context",
        description: "Checked 2 sources.",
        entries: [
          {
            type: "tool",
            key: "tool:read",
            workspaceBinding: { projectId: null, projectName: null },
            call: {
              step: 1,
              type: "tool_call",
              toolName: "read",
              args: { path: "/tmp/task.md" },
              timestamp: "2026-05-27T00:00:00.000Z",
            },
            result: {
              step: 1,
              type: "tool_result",
              toolName: "read",
              result: "task notes",
              timestamp: "2026-05-27T00:00:01.000Z",
            },
          },
          {
            type: "tool",
            key: "tool:grep",
            workspaceBinding: { projectId: null, projectName: null },
            call: {
              step: 2,
              type: "tool_call",
              toolName: "grep",
              args: { query: "deadline" },
              timestamp: "2026-05-27T00:00:02.000Z",
            },
            result: {
              step: 2,
              type: "tool_result",
              toolName: "grep",
              result: "deadline found",
              timestamp: "2026-05-27T00:00:03.000Z",
            },
          },
        ],
      }),
    );

    expect(screen.getByText("Reviewed related context")).toBeInTheDocument();
    expect(screen.queryByText(terminalPromptMatcher)).not.toBeInTheDocument();
    expect(screen.queryByText(/\bread\b/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\bgrep\b/)).not.toBeInTheDocument();
    expect(screen.queryByText(rawPathArgMatcher)).not.toBeInTheDocument();
    expect(screen.queryByText(rawQueryArgMatcher)).not.toBeInTheDocument();
    expect(screen.queryByText(/task notes/)).not.toBeInTheDocument();
    expect(screen.queryByText(/deadline found/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /details/i }));

    expect(screen.getAllByText(/\bread\b/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\bgrep\b/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(rawPathArgMatcher).length).toBeGreaterThan(0);
    expect(screen.getAllByText(rawQueryArgMatcher).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/task notes/)).toHaveLength(1);
    expect(screen.getAllByText(/deadline found/)).toHaveLength(1);

    fireEvent.click(screen.getAllByRole("button")[1]);

    expect(screen.queryAllByText(/task notes/).length).toBeLessThanOrEqual(1);
  });

  it("renders agent markdown descriptions as rich content", () => {
    renderActivityRow(
      activity({
        kind: "agent-message",
        tone: "discussion",
        title: "Liaoran",
        description: "# Terminal Plan\n\n- Confirm markdown rendering",
        isExpandable: false,
        entries: [],
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Terminal Plan" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Confirm markdown rendering")).toBeInTheDocument();
  });
});

describe("AgentTaskLogFeed", () => {
  it("shows complete assistant text instead of compacting it", () => {
    const longText = [
      "I checked the relevant notes and found three concrete follow-up items.",
      "First, confirm the design owner before starting implementation.",
      "Second, update the implementation checklist with the mobile terminal behavior.",
      "Third, keep the task open until the user explicitly signs off.",
      "This final sentence must remain visible in the web agent terminal.",
    ].join("\n");

    hookState.messages = [
      {
        id: "assistant-long",
        role: "assistant",
        metadata: { createdAt: "2026-05-27T00:00:00.000Z" },
        parts: [{ type: "text", text: longText }],
      },
    ];

    render(
      <I18nProvider>
        <AgentTaskLogFeed agentTaskId="agent-task-1" />
      </I18nProvider>,
    );

    expect(
      screen.getByText(/This final sentence must remain visible/),
    ).toBeInTheDocument();
  });

  it("renders assistant markdown output in the web terminal", () => {
    hookState.messages = [
      {
        id: "assistant-markdown",
        role: "assistant",
        metadata: { createdAt: "2026-05-27T00:00:00.000Z" },
        parts: [
          {
            type: "text",
            text: "# Terminal Plan\n\n- Confirm markdown rendering",
          },
        ],
      },
    ];

    render(
      <I18nProvider>
        <AgentTaskLogFeed agentTaskId="agent-task-1" />
      </I18nProvider>,
    );

    expect(
      screen.getByRole("heading", { name: "Terminal Plan" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Confirm markdown rendering")).toBeInTheDocument();
  });
});
