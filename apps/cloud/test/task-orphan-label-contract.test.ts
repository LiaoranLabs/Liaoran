import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import * as schema from "../src/db/schema/tenant";

import { getTenantDb, runEntityWrite } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import { createTask, getTask, listTasks } from "../src/services/task";

async function provisionedDb() {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  return getTenantDb(userId, userData);
}

function labelSummaries(
  labels: Array<{ name: string; kind: string; color?: string | null }> = [],
) {
  return labels
    .map((label) => ({
      name: label.name,
      kind: label.kind,
      color: label.color,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

describe("task orphan label contract", () => {
  it("returns task label links even when the label row is missing", async () => {
    const db = await provisionedDb();
    const taskId = crypto.randomUUID();
    await createTask(db, { id: taskId, title: "Orphan label" });

    // Links intentionally support missing labels; PostgreSQL has no FK here.
    await runEntityWrite(db, {
      entity: "task_labels",
      statement: (tx) =>
        tx
          .insert(schema.taskLabels)
          .values({ taskId, labelName: "c" })
          .returning(),
    });
    await runEntityWrite(db, {
      entity: "task_labels",
      statement: (tx) =>
        tx
          .insert(schema.taskLabels)
          .values({ taskId, labelName: "@missing-context" })
          .returning(),
    });

    const listed = (await listTasks(db)).find((task) => task.id === taskId);
    expect(labelSummaries(listed?.labels)).toEqual([
      { name: "@missing-context", kind: "context", color: null },
      { name: "c", kind: "label", color: null },
    ]);

    const detail = await getTask(db, taskId);
    expect(labelSummaries(detail?.labels).map((label) => label.name)).toEqual([
      "@missing-context",
      "c",
    ]);
  });
});
