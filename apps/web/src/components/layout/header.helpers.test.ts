import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { getActiveProjectChatState } from "./header.helpers";

describe("header helpers", () => {
  it("keeps the header brand display localized", () => {
    const source = readFileSync(resolve(__dirname, "header.tsx"), "utf8");

    expect(source).toContain('alt={t("login.logoAlt")}');
    expect(source).toContain('t("brand.displayName")');
    expect(source).not.toContain('alt="Liaoran logo"');
    expect(source).not.toContain(">Liaoran</span>");
  });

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

  it("localizes the built-in Liaoran agent name in active chat metadata", () => {
    expect(
      getActiveProjectChatState(
        "project-1",
        {
          projectId: "project-1",
          agentId: "agent-1",
          agentName: "Liaoran",
        },
        "expanded",
        "了然",
      ),
    ).toEqual({
      agentName: "了然",
      toggleLabel: "Collapse chat sidebar",
      toggleTitle: "Collapse chat with 了然",
    });
  });
});
