import { describe, expect, it } from "vitest";

import { createTask, listTasks } from "../src/services/task";
import { provisionTestUser } from "./user-fixture";

describe("task label query batching", () => {
  it("lists labels when the task count exceeds the D1 bind parameter limit", async () => {
    const { db } = await provisionTestUser();

    for (let index = 0; index < 101; index += 1) {
      await createTask(db, {
        title: `Task ${index}`,
        contexts: index === 100 ? ["@batched"] : undefined,
      });
    }

    const tasks = await listTasks(db);

    expect(tasks).toHaveLength(101);
    expect(tasks.find((task) => task.title === "Task 100")?.labels).toEqual([
      expect.objectContaining({ kind: "context", name: "@batched" }),
    ]);
  });
});
