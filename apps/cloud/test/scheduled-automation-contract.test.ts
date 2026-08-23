import { describe, expect, it } from "vitest";

import {
  planGateRunPolicy,
  withScheduledAutomationContract,
} from "../src/agent/scheduled-automation";
import {
  isQuietScheduledAutomation,
  TASK_ASSISTANT_MODE_MARKER,
} from "../src/lib/task-automation-mode";

describe("scheduled automation lifecycle contract", () => {
  it("opts only explicitly marked recurring assistants into quiet mode", () => {
    expect(
      isQuietScheduledAutomation({
        description: `Instructions\n${TASK_ASSISTANT_MODE_MARKER}`,
        recurrence: { rule: "daily" },
      }),
    ).toBe(true);
    expect(
      isQuietScheduledAutomation({
        description: `Instructions\n${TASK_ASSISTANT_MODE_MARKER}`,
        recurrence: null,
      }),
    ).toBe(false);
    expect(
      isQuietScheduledAutomation({
        description: "Ordinary weekly report",
        recurrence: { rule: "weekly" },
      }),
    ).toBe(false);
  });

  it("does not alter ordinary agent system prompts", () => {
    expect(withScheduledAutomationContract("Base prompt", false)).toBe(
      "Base prompt",
    );
  });

  it("protects the recurring control task and requires a quiet settle", () => {
    const system = withScheduledAutomationContract("Base prompt", true);

    expect(system).toContain("override any conflicting default instruction");
    expect(system).toContain(
      "Never update, complete, reassign, or comment on that control task",
    );
    expect(system).toContain("Do not call update_plan");
    expect(system).toContain("finish silently");
    expect(system).toContain("at most one focused clarification");
    expect(system).toContain("never wait, park the run, or enter discussion");
  });

  it("never parks a scheduled run at a plan gate", () => {
    const first = planGateRunPolicy("webAccess", {
      alreadyWarned: false,
      quietScheduledAutomation: true,
    });
    const repeated = planGateRunPolicy("webAccess", {
      alreadyWarned: true,
      quietScheduledAutomation: true,
    });

    expect(first.parkForUserDecision).toBe(false);
    expect(first.reason).toContain("end this scheduled run");
    expect(repeated.parkForUserDecision).toBe(false);
    expect(repeated.reason).toContain("Stop calling tools");
    expect(repeated.reason).toContain("Do not pause, wait, or enter discussion");
  });

  it("keeps the existing question-parking policy for ordinary runs", () => {
    expect(
      planGateRunPolicy("webAccess", {
        alreadyWarned: false,
        quietScheduledAutomation: false,
      }).parkForUserDecision,
    ).toBe(false);
    expect(
      planGateRunPolicy("webAccess", {
        alreadyWarned: true,
        quietScheduledAutomation: false,
      }).parkForUserDecision,
    ).toBe(true);
  });
});
