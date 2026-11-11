import { taskDueDate } from "./task-schedule.ts";
import { getTaskReminderTriggerAt } from "./task-reminders.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Task } from "./schemas/index.ts";
import {
  decodeTaskExport,
  encodeTaskExport,
  prepareTaskImport,
  TASK_EXPORT_MAX_BASE64_CHARACTERS,
  TASK_EXPORT_MAX_DECODED_BYTES,
  TASK_EXPORT_KIND,
  TASK_EXPORT_VERSION,
  TaskImportExportError,
  unresolvedImportWarnings,
  type TaskExportPayload,
} from "./task-import-export.ts";

function task(overrides: Partial<Task> = {}): Task {
  const now = new Date("2026-08-23T00:00:00.000Z");
  return {
    id: "source-task",
    title: "Daily research",
    status: "next",
    kind: "user",
    description: "Find an answer.\n<!-- liaoran:automation-mode=private -->",
    priority: "high",
    energyLevel: "medium",
    isFocusedToday: false,
    dueDate: new Date("2026-08-24T09:00:00.000Z"),
    startDate: null,
    reviewAt: null,
    completedAt: null,
    recurrence: { rule: "daily", strategy: "fluid" },
    trigger: null,
    attachments: null,
    checklist: null,
    projectId: "private-project",
    sectionId: "private-section",
    parentTaskId: null,
    assigneeId: "source-agent",
    agentLastRunId: "private-run",
    agentLastTouchedAt: null,
    agentReviewedAt: null,
    blockerReason: null,
    blockedBy: [],
    blocks: [],
    orderNums: null,
    deletedAt: null,
    purgedAt: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    labels: [],
    ...overrides,
  };
}

function payload(
  overrides: Partial<TaskExportPayload["task"]> = {},
  owner: TaskExportPayload["owner"] = "liaoran",
): TaskExportPayload {
  return {
    kind: TASK_EXPORT_KIND,
    version: TASK_EXPORT_VERSION,
    owner,
    task: {
      title: "Imported task",
      description: null,
      priority: null,
      energyLevel: null,
      dueDate: "2026-08-24T09:00:00.000Z",
      recurrence: null,
      ...overrides,
    },
  };
}

function encodeUnknown(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64");
}

describe("task import and export", () => {
  it("round trips an event schedule without requiring a due date", () => {
    const trigger = { event: "task.updated", enabled: true } as const;
    const exported = decodeTaskExport(encodeTaskExport(task({
      dueDate: null,
      recurrence: null,
      trigger,
    })));
    const prepared = prepareTaskImport(exported, { liaoranAgentId: "recipient-agent" });
    assert.deepEqual(prepared.input.trigger, trigger);
    assert.equal(prepared.input.dueDate, null);
    assert.equal(prepared.input.assigneeId, "recipient-agent");
    assert.deepEqual(unresolvedImportWarnings(
      prepared.warnings,
      prepared.sourceHadSchedule,
      null,
      null,
      new Date(),
      { trigger },
    ), []);
  });
  it("keeps a future date-only hourly import at its first midnight trigger", () => {
    const timezone = "America/New_York";
    const dueDate = taskDueDate("2026-09-24", null, timezone);
    for (const exportedDate of ["2026-09-24", dueDate.toISOString()]) {
      const { input } = prepareTaskImport(
        payload({
          dueDate: exportedDate,
          time: null,
          timezone,
          recurrence: {
            rule: "interval",
            intervalMinutes: 60,
            strategy: "fluid",
          },
        }),
        { liaoranAgentId: "agent", now: new Date("2026-09-23T12:00:00Z") },
      );
      assert.equal(input.time, null);
      assert.equal(input.dueDate?.toISOString(), dueDate.toISOString());
      assert.equal(
        getTaskReminderTriggerAt(input.dueDate!, input).toISOString(),
        "2026-09-24T04:00:00.000Z",
      );
    }
  });

  it("round trips an explicit zone and advances a date-only import by its local calendar", () => {
    const timezone = "America/New_York";
    const original = task({
      dueDate: taskDueDate("2026-03-08", null, timezone),
      time: null,
      timezone,
    });
    const exported = decodeTaskExport(encodeTaskExport(original));
    assert.equal(exported.task.timezone, timezone);
    assert.equal(exported.task.time, null);
    const imported = prepareTaskImport(exported, {
      liaoranAgentId: "target-agent",
      now: new Date("2026-03-08T06:00:00Z"),
    });
    assert.equal(imported.input.timezone, timezone);
    assert.equal(imported.input.time, null);
    assert.equal(
      imported.input.dueDate?.toISOString(),
      "2026-03-10T03:59:59.999Z",
    );
  });

  it("encodes only portable task fields and semantic ownership", () => {
    const encoded = encodeTaskExport(task());
    const exported = decodeTaskExport(encoded);
    assert.deepEqual(exported, {
      kind: "liaoran.task",
      version: 1,
      owner: "liaoran",
      task: {
        title: "Daily research",
        description: "Find an answer.",
        priority: "high",
        energyLevel: "medium",
        dueDate: "2026-08-24T09:00:00.000Z",
        recurrence: { rule: "daily", strategy: "fluid" },
      },
    });
    const json = JSON.stringify(exported);
    for (const privateValue of [
      "source-task",
      "source-agent",
      "private-project",
      "private-section",
      "private-run",
      "automation-mode",
    ]) {
      assert.equal(json.includes(privateValue), false);
    }

    assert.equal(
      decodeTaskExport(encodeTaskExport(task({ assigneeId: null }))).owner,
      "user",
    );
    assert.equal(
      decodeTaskExport(encodeTaskExport(task(), { owner: "user" })).owner,
      "user",
    );
    assert.equal(
      decodeTaskExport(encodeTaskExport(task({ title: "" }))).task.title,
      "",
    );
  });

  it("round-trips Unicode through copyable Base64 text", () => {
    const encoded = encodeTaskExport(
      task({ title: "每天整理 📚", description: "回答：可以。" }),
    );
    assert.match(encoded, /^[A-Za-z0-9+/]+={0,2}$/);
    assert.equal(
      JSON.parse(Buffer.from(encoded, "base64").toString("utf8")).task.title,
      "每天整理 📚",
    );
    assert.equal(decodeTaskExport(`\n${encoded}\n`).task.title, "每天整理 📚");
    assert.equal(decodeTaskExport(encoded).task.description, "回答：可以。");
  });

  it("preserves date-only due and recurrence end as local calendar days", () => {
    const dueDate = new Date(2026, 7, 24);
    dueDate.setHours(23, 59, 59, 999);
    const until = new Date(2026, 7, 30);
    until.setHours(23, 59, 59, 999);

    const exported = decodeTaskExport(
      encodeTaskExport(
        task({
          assigneeId: null,
          dueDate,
          recurrence: {
            rule: "daily",
            strategy: "fluid",
            until: until.toISOString(),
          },
        }),
      ),
    );
    assert.equal(exported.task.dueDate, "2026-08-24");
    assert.equal(exported.task.recurrence?.until, "2026-08-30");

    const prepared = prepareTaskImport(exported);
    assert.equal(prepared.input.dueDate?.getFullYear(), 2026);
    assert.equal(prepared.input.dueDate?.getMonth(), 7);
    assert.equal(prepared.input.dueDate?.getDate(), 24);
    assert.equal(prepared.input.dueDate?.getHours(), 23);
    assert.equal(prepared.input.dueDate?.getMinutes(), 59);
    const preparedUntil = new Date(prepared.input.recurrence?.until ?? "");
    assert.equal(preparedUntil.getFullYear(), 2026);
    assert.equal(preparedUntil.getMonth(), 7);
    assert.equal(preparedUntil.getDate(), 30);
    assert.equal(preparedUntil.getHours(), 23);
    assert.equal(preparedUntil.getMinutes(), 59);
  });

  it("exports task content larger than the old 128 KiB limit", () => {
    const description = "x".repeat(200 * 1024);
    const exported = decodeTaskExport(
      encodeTaskExport(task({ description, assigneeId: null })),
    );
    assert.equal(exported.task.description, description);
  });

  it("imports a user task into the inbox without requiring an agent", () => {
    const dueDate = "2026-08-20T09:00:00.000Z";
    const prepared = prepareTaskImport(
      payload(
        {
          dueDate,
          recurrence: { rule: "daily", strategy: "fluid" },
        },
        "user",
      ),
      { now: new Date("2026-08-25T00:00:00.000Z") },
    );
    assert.deepEqual(prepared.warnings, []);
    assert.equal(prepared.input.status, "inbox");
    assert.equal(prepared.input.assigneeId, null);
    assert.equal(prepared.input.dueDate?.toISOString(), dueDate);
    assert.deepEqual(prepared.input.recurrence, {
      rule: "daily",
      strategy: "fluid",
    });
  });

  it("binds a Liaoran task to the recipient's agent", () => {
    assert.throws(
      () => prepareTaskImport(payload(), {}),
      (error) =>
        error instanceof TaskImportExportError &&
        error.code === "agent_required",
    );
    const prepared = prepareTaskImport(payload(), {
      liaoranAgentId: "recipient-agent",
    });
    assert.equal(prepared.input.status, "next");
    assert.equal(prepared.input.assigneeId, "recipient-agent");
  });

  it("accepts canonical positive recurrence intervals", () => {
    const exported = decodeTaskExport(
      encodeUnknown(
        payload({
          recurrence: {
            rule: "interval",
            intervalMinutes: 1,
            strategy: "fluid",
          },
        }),
      ),
    );
    assert.equal(exported.task.recurrence?.intervalMinutes, 1);
  });

  it("rejects invalid, oversized, unsupported, and non-positive content", () => {
    assert.throws(
      () => decodeTaskExport("not base64!"),
      (error) =>
        error instanceof TaskImportExportError && error.code === "invalid",
    );
    assert.throws(
      () => decodeTaskExport("A".repeat(TASK_EXPORT_MAX_BASE64_CHARACTERS + 1)),
      (error) =>
        error instanceof TaskImportExportError && error.code === "too_large",
    );
    assert.throws(
      () =>
        decodeTaskExport(
          Buffer.alloc(TASK_EXPORT_MAX_DECODED_BYTES + 1).toString("base64"),
        ),
      (error) =>
        error instanceof TaskImportExportError && error.code === "too_large",
    );
    assert.throws(
      () =>
        decodeTaskExport(
          encodeUnknown({
            kind: TASK_EXPORT_KIND,
            version: 2,
            owner: "user",
            task: {},
          }),
        ),
      (error) =>
        error instanceof TaskImportExportError &&
        error.code === "unsupported_version",
    );
    assert.throws(
      () =>
        decodeTaskExport(
          encodeUnknown(
            payload({
              recurrence: {
                rule: "interval",
                intervalMinutes: 0,
                strategy: "fluid",
              },
            }),
          ),
        ),
      (error) =>
        error instanceof TaskImportExportError && error.code === "invalid",
    );
  });

  it("requires a new time for an expired one-shot Liaoran task", () => {
    const prepared = prepareTaskImport(payload(), {
      liaoranAgentId: "recipient-agent",
      now: new Date("2026-08-25T00:00:00.000Z"),
    });
    assert.deepEqual(prepared.warnings, ["past_one_shot"]);
    assert.equal(prepared.input.dueDate, null);
  });

  it("advances a stale recurring Liaoran task", () => {
    const prepared = prepareTaskImport(
      payload({
        dueDate: "2026-08-23T09:00:00.000Z",
        recurrence: { rule: "daily", strategy: "fluid" },
      }),
      {
        liaoranAgentId: "recipient-agent",
        now: new Date("2026-08-25T00:00:00.000Z"),
      },
    );
    assert.deepEqual(prepared.warnings, []);
    assert.equal(
      prepared.input.dueDate?.toISOString(),
      "2026-08-25T09:00:00.000Z",
    );
  });
});
