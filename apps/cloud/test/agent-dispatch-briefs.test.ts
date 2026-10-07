import { describe, expect, it } from "vitest";

import { scheduledTriggeredBrief } from "../src/services/agent-dispatch";

const NOW = new Date("2026-08-23T06:00:00.000Z");
const TRIGGER_AT = "2026-08-23T06:00:00.000Z";

describe("scheduled agent dispatch briefs", () => {
  it("tells a recurring run to report useful output explicitly without completing the schedule task", () => {
    const brief = scheduledTriggeredBrief({
      taskId: "recurring-task",
      triggerAt: TRIGGER_AT,
      now: NOW,
      recurring: true,
      quietScheduledAutomation: true,
    });

    expect(brief).toContain("task_comment");
    expect(brief).toMatch(/recurr|schedule/i);
    expect(brief).toContain("do not call task_comment");
    expect(brief).toContain("exactly zero final assistant-text characters");
    expect(brief).toContain("call finish_scheduled_run exactly once");
    expect(brief).toContain("not published as a task comment");
    expect(brief).not.toContain("mark it done via task_update");
  });

  it("keeps an ordinary recurring task visible while leaving recurrence to the scheduler", () => {
    const brief = scheduledTriggeredBrief({
      taskId: "weekly-report",
      triggerAt: TRIGGER_AT,
      now: NOW,
      recurring: true,
      quietScheduledAutomation: false,
    });

    expect(brief).toContain("Scheduled recurring run");
    expect(brief).toContain("call finish_scheduled_run exactly once");
    expect(brief).toContain("scheduler advances");
    expect(brief).toContain("exactly zero final assistant-text characters");
    expect(brief).toContain("do not call task_comment");
    expect(brief).toContain("not published as a task comment");
    expect(brief).not.toContain("finish quietly");
  });

  it("still tells a one-shot run to mark the task done", () => {
    const brief = scheduledTriggeredBrief({
      taskId: "one-shot-task",
      triggerAt: TRIGGER_AT,
      now: NOW,
      recurring: false,
    });

    expect(brief).toContain("mark it done via task_update");
    expect(brief).toContain("call finish_scheduled_run exactly once");
    expect(brief).toContain("exactly zero final assistant-text characters");
    expect(brief).toContain("do not call task_comment");
    expect(brief).toContain("not published as a task comment");
  });
});
