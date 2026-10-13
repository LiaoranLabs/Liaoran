import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import {
  buildRuntimeContext,
  currentTaskLine,
  currentTimeLine,
  todaySnapshotLine,
  withTurnContext,
} from "../src/agent/runtime-context";
import { buildAgentSystemPrompt } from "../src/lib/agent-language";

const planFeatures = {
  maxTasks: null,
  maxProjects: null,
  webAccess: true,
  codeExecution: false,
  skills: true,
  mcpAccess: false,
  customAgents: false,
  sandbox: false,
};

describe("agent runtime context", () => {
  it("states the user's time zone and plan limits without the clock time", () => {
    const context = buildRuntimeContext({
      timezone: "Asia/Shanghai",
      planFeatures,
      projects: ["Home"],
      labels: ["finance"],
      contexts: ["@phone"],
    });
    expect(context).toContain("User time zone: Asia/Shanghai.");
    expect(context).toContain(
      "Not included in the user's plan: Agent code execution, MCP access, Custom Agent, Sandbox.",
    );
    expect(context).toContain("Projects: Home.");
    expect(context).toContain("Contexts: @phone.");
  });

  it("caps long name lists and omits unknown plans and empty lists", () => {
    const context = buildRuntimeContext({
      timezone: "UTC",
      planFeatures: null,
      projects: Array.from({ length: 25 }, (_, index) => `P${index}`),
    });
    expect(context).toContain("P19 (+5 more)");
    expect(context).not.toContain("P20,");
    expect(context).not.toContain("plan");
    expect(context).not.toContain("Labels:");
  });

  it("is appended after the stable prompt sections", () => {
    const prompt = buildAgentSystemPrompt({
      baseSystem: "BASE",
      workspacePrimer: "PRIMER",
      responseLanguage: "English",
      runtimeContext: "## Runtime Context",
    });
    expect(prompt.indexOf("BASE")).toBe(0);
    expect(prompt.endsWith("## Runtime Context")).toBe(true);
    expect(prompt.indexOf("PRIMER")).toBeLessThan(
      prompt.indexOf("## Runtime Context"),
    );
  });
});

describe("current time stamp", () => {
  const line = currentTimeLine(
    new Date("2026-10-13T07:42:00Z"),
    "Asia/Shanghai",
  );

  it("formats local time with the zone and offset", () => {
    expect(line).toBe(
      "[Current time: 2026-10-13 Tue 15:42, Asia/Shanghai (UTC+08:00)]",
    );
  });

  it("stamps only the latest user message without mutating history", () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "first" },
      { role: "assistant", content: "ok" },
      { role: "user", content: [{ type: "text", text: "second" }] },
      { role: "assistant", content: "thinking" },
    ];
    const stamped = withTurnContext(messages, [line]);
    expect(stamped[0]).toEqual({ role: "user", content: "first" });
    expect(stamped[2]).toEqual({
      role: "user",
      content: [
        { type: "text", text: line },
        { type: "text", text: "second" },
      ],
    });
    expect(messages[2]).toEqual({
      role: "user",
      content: [{ type: "text", text: "second" }],
    });
    expect(
      withTurnContext([{ role: "user", content: "hi" }], [line])[0],
    ).toEqual({ role: "user", content: `${line}\nhi` });
    const noUser: ModelMessage[] = [{ role: "system", content: "s" }];
    expect(withTurnContext(noUser, [line])).toBe(noUser);
  });
});

describe("turn context lines", () => {
  it("summarizes the day and lists a few ids per bucket", () => {
    expect(
      todaySnapshotLine({
        overdue: { count: 1, items: [{ id: "t1", title: "Pay rent" }] },
        dueToday: {
          count: 4,
          items: [
            { id: "t2", title: "Send invoice" },
            { id: "t3", title: "A".repeat(50) },
            { id: "t4", title: "Call" },
          ],
        },
        focused: 2,
        inbox: 0,
      }),
    ).toBe(
      `[Today: 1 overdue (t1 "Pay rent"), 4 due today (t2 "Send invoice", t3 "${"A".repeat(39)}…", t4 "Call", +1 more), 2 focused]`,
    );
    expect(
      todaySnapshotLine({
        overdue: { count: 0, items: [] },
        dueToday: { count: 0, items: [] },
        focused: 0,
        inbox: 0,
      }),
    ).toBe("[Today: nothing overdue or due today, Inbox empty]");
  });

  it("describes the current task in the task's zone", () => {
    expect(
      currentTaskLine(
        {
          id: "t9",
          title: "Draft Q4 plan",
          status: "next",
          dueDate: "2026-10-14T07:00:00.000Z",
          time: "15:00",
          timezone: "Asia/Shanghai",
          assigneeId: "agent-1",
          recurrence: { rule: "weekly" },
        },
        { agentId: "agent-1", projectName: "Work" },
      ),
    ).toBe(
      '[Current task: t9 "Draft Q4 plan" · next · due 2026-10-14 15:00 (Asia/Shanghai) · project Work · assigned to you · repeats weekly]',
    );
    expect(
      currentTaskLine(
        { id: "t8", title: "Errand", status: "inbox", assigneeId: null },
        { agentId: "agent-1" },
      ),
    ).toBe('[Current task: t8 "Errand" · inbox · no due date · unassigned]');
  });
});
