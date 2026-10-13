import { describe, expect, it } from "vitest";

import * as taskService from "../src/services/task";
import { provisionTestUser } from "./user-fixture";

describe("open task snapshot rows", () => {
  it("returns open user tasks with only the fields the snapshot needs", async () => {
    const { db } = await provisionTestUser();
    const open = await taskService.createTask(db, {
      title: "Pay rent",
      status: "next",
      dueDate: new Date("2026-10-13T08:00:00Z"),
      time: "16:00",
      timezone: "Asia/Shanghai",
    });
    await taskService.createTask(db, { title: "Finished", status: "done" });
    const inbox = await taskService.createTask(db, { title: "Capture" });

    const rows = await taskService.listOpenTaskSnapshotRows(db);

    expect(rows.map((row) => row.id).sort()).toEqual(
      [open.id, inbox.id].sort(),
    );
    expect(rows.find((row) => row.id === open.id)).toEqual({
      id: open.id,
      title: "Pay rent",
      status: "next",
      dueDate: "2026-10-13T08:00:00.000Z",
      time: "16:00",
      timezone: "Asia/Shanghai",
      isFocusedToday: null,
    });
  });
});
