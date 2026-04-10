import { describe, expect, it } from "vitest";

import { getActiveProjectChatState } from "./header.helpers";

describe("header helpers", () => {
  it("ignores chats from other projects", () => {
    expect(
      getActiveProjectChatState("project-1", {
        projectId: "project-2",
        agentId: "agent-1",
        agentName: "Reviewer",
      }, "expanded"),
    ).toBeNull();
  });

  it("returns toggle metadata for the current project's active chat", () => {
    expect(
      getActiveProjectChatState("project-1", {
        projectId: "project-1",
        agentId: "agent-1",
        agentName: "Reviewer",
      }, "expanded"),
    ).toEqual({
      agentName: "Reviewer",
      toggleLabel: "Collapse chat sidebar",
      toggleTitle: "Collapse chat with Reviewer",
    });

    expect(
      getActiveProjectChatState("project-1", {
        projectId: "project-1",
        agentId: "agent-1",
        agentName: "Reviewer",
      }, "collapsed"),
    ).toEqual({
      agentName: "Reviewer",
      toggleLabel: "Expand chat sidebar",
      toggleTitle: "Expand chat with Reviewer",
    });
  });
});
