import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AgentActivityItem } from "@liaoran/shared/agent/activity";
import { I18nProvider } from "@/lib/i18n";
import { ActivityTimelineRow } from "./agent-task-log-feed";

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
    /\$\s*(?:$|\b(?:task_update|read|grep)\b)/,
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

  it("reveals raw tool details after expansion", () => {
    renderActivityRow(activity({}));

    fireEvent.click(screen.getByRole("button", { name: /details/i }));

    expect(screen.getAllByText(terminalPromptMatcher).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\btask_update\b/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(rawStatusArgMatcher).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Task updated/).length).toBeGreaterThan(0);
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
});
