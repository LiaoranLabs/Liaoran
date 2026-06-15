import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const taskCreateDialogSource = readFileSync(
  new URL("./task-create-dialog.tsx", import.meta.url),
  "utf8",
);
const quickAddBarSource = readFileSync(
  new URL("./quick-add-bar.tsx", import.meta.url),
  "utf8",
);
const taskItemSource = readFileSync(
  new URL("./task-item.tsx", import.meta.url),
  "utf8",
);

describe("task create focus contract", () => {
  it("requests list focus for the task returned by the create dialog", () => {
    expect(taskCreateDialogSource).toContain("requestTaskListFocus(task.id)");
  });

  it("requests list focus for the optimistic task created by quick add", () => {
    expect(quickAddBarSource).toContain("requestTaskListFocus(id)");
  });

  it("task rows consume the matching focus request and focus themselves", () => {
    expect(taskItemSource).toContain("consumeTaskListFocus(task.id)");
    expect(taskItemSource).toContain("rowRef.current?.focus");
    expect(taskItemSource).toContain("scrollIntoView");
  });
});
