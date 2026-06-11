import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL("./task-detail-dialog.tsx", import.meta.url),
  "utf8",
);

describe("TaskDetailDialog review ack contract", () => {
  it("acks review from the detail body without relying on derived review state", () => {
    expect(source).toContain("useAutoAckTaskOnMount(task?.id);");
    expect(source).not.toContain("useAutoAckTaskOnMount(reviewAckTaskId);");
  });

  it("loads the review notification banner only while the task is awaiting review", () => {
    expect(source).toContain("const { data: run } = useClarify(");
    expect(source).toContain("unreviewed ? task.clarifyLastRunId ?? null : null");
  });
});
