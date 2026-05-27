import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AgentActivityItem } from "@liaoran/shared/agent/activity";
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

describe("ActivityTimelineRow", () => {
  it("shows an ordinary activity row without terminal prompt or raw output by default", () => {
    render(<ActivityTimelineRow activity={activity({})} />);

    expect(screen.getByText("Updated task details")).toBeInTheDocument();
    expect(screen.queryByText("$")).not.toBeInTheDocument();
    expect(screen.queryByText("task_update")).not.toBeInTheDocument();
    expect(screen.queryByText("Task updated")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /view details/i }),
    ).toBeInTheDocument();
  });

  it("reveals raw tool details after expansion", () => {
    render(<ActivityTimelineRow activity={activity({})} />);

    fireEvent.click(screen.getByRole("button", { name: /view details/i }));

    expect(screen.getByText("$")).toBeInTheDocument();
    expect(screen.getByText("task_update")).toBeInTheDocument();
    expect(screen.getByText("Task updated")).toBeInTheDocument();
  });

  it("shows grouped context rows as one expandable activity", () => {
    render(
      <ActivityTimelineRow
        activity={activity({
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
        })}
      />,
    );

    expect(screen.getByText("Reviewed related context")).toBeInTheDocument();
    expect(screen.queryByText("read")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /view details/i }));

    const details = screen.getByTestId("activity-details");
    expect(within(details).getByText("read")).toBeInTheDocument();
    expect(within(details).getByText("grep")).toBeInTheDocument();
  });
});
