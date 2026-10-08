import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { getTenantDb } from "../src/db";
import { getTask, updateTask } from "../src/services/task";
import { fixture, insert, task, update } from "./sync-test-helpers";

it("syncs task alarm settings and clears them when a server writer removes the clock", async () => {
  const f = fixture();
  const id = crypto.randomUUID();
  await f.accepted([insert("tasks", task(id, {
    dueDate: "2035-06-02T09:00:00Z", time: "09:00", timezone: "UTC",
    alarmEnabled: 1,
  }))]);
  const db = await getTenantDb(f.userId, env);
  expect((await getTask(db, id))!.alarmEnabled).toBe(true);
  expect((await f.deltas()).actions.at(-1)!.data.alarmEnabled).toBe(1);
  await f.accepted([update("tasks", id, { alarmEnabled: 0 })]);
  expect((await getTask(db, id))!.alarmEnabled).toBe(false);
  await f.accepted([update("tasks", id, { alarmEnabled: 1 })]);
  await updateTask(db, id, { time: null });
  expect((await getTask(db, id))!.alarmEnabled).toBe(false);
  expect((await f.deltas()).actions.at(-1)!.data.alarmEnabled).toBe(0);
});
