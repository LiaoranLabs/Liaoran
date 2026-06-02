import { describe, expect, it } from "vitest";

import { parseNotificationKindFilter } from "../src/routes/notifications";

describe("notification route kind filter", () => {
  it("accepts task reminder notifications", () => {
    expect(parseNotificationKindFilter("task_reminder")).toBe("task_reminder");
  });

  it("ignores unknown notification kinds", () => {
    expect(parseNotificationKindFilter("not_a_kind")).toBeUndefined();
  });
});
