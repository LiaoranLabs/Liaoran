import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  getTaskPillVariant,
  getTaskStateValue,
} from "./task-pill-variant.ts";

describe("task pill variant", () => {
  it("derives scheduled only from agent-owned next tasks with a due date", () => {
    const dueDate = new Date("2026-07-01T12:00:00.000Z");

    assert.equal(getTaskStateValue({ status: "next", dueDate }), "next");
    assert.equal(getTaskPillVariant({ status: "next", dueDate }), "next");

    assert.equal(
      getTaskStateValue({ status: "next", dueDate }, { agentOwned: true }),
      "scheduled",
    );
    assert.equal(
      getTaskPillVariant({ status: "next", dueDate }, { agentOwned: true }),
      "scheduled",
    );

    assert.equal(getTaskStateValue({ status: "inbox", dueDate }), "inbox");
    assert.equal(
      getTaskPillVariant({ status: "inbox", dueDate }, { agentOwned: true }),
      "inbox",
    );
  });
});
