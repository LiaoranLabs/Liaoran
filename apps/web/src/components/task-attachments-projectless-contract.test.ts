import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const componentRoot = join(process.cwd(), "src/components");

function readComponent(path: string) {
  return readFileSync(join(componentRoot, path), "utf8");
}

describe("web task attachment projectless contract", () => {
  it("quick add uploads staged attachments even when no project is selected", () => {
    const source = readComponent("task-create-dialog.tsx");

    expect(source).not.toContain("task.detail.attachments.needsProject");
    expect(source).not.toContain(
      "attachments.length > 0 && task?.id && projectId",
    );
    expect(source).toContain("attachments.length > 0 && task?.id");
  });

  it("task detail always exposes manual upload controls", () => {
    const source = readComponent("task-detail-dialog.tsx");

    expect(source).not.toContain("task.detail.attachments.needsProject");
    expect(source).not.toContain("if (items.length === 0 && !hasProject)");
    expect(source).not.toContain("const dragProps = hasProject");
  });
});
