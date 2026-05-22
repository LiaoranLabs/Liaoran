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

  it("quick add exposes attachment picking from the task chip strip", () => {
    const createDialog = readComponent("task-create-dialog.tsx");
    const metaChipStrip = readComponent("task/meta-chip-strip.tsx");

    expect(metaChipStrip).toContain("extraChips?: React.ReactNode");
    expect(metaChipStrip).toContain("{extraChips}");
    expect(createDialog).toContain("extraChips={");
    expect(createDialog).toContain("<AttachTaskChip");
    expect(createDialog).toContain('aria-label="Attach"');
    expect(createDialog).not.toContain("task.detail.attachments.upload");
  });

  it("task detail always exposes manual upload controls", () => {
    const source = readComponent("task-detail-dialog.tsx");

    expect(source).not.toContain("task.detail.attachments.needsProject");
    expect(source).not.toContain("if (items.length === 0 && !hasProject)");
    expect(source).not.toContain("const dragProps = hasProject");
  });

  it("task detail exposes attachment delete controls", () => {
    const detail = readComponent("task-detail-dialog.tsx");
    const hooks = readFileSync(join(process.cwd(), "src/hooks/use-tasks.ts"), "utf8");

    expect(hooks).toContain("export function useDeleteTaskAttachment");
    expect(hooks).toContain(
      "/tasks/${taskId}/attachments/${encodeURIComponent(attachmentId)}",
    );
    expect(detail).toContain("useDeleteTaskAttachment");
    expect(detail).toContain("deleteAttachment.mutate");
    expect(detail).toContain("task.detail.attachments.deleteError");
  });
});
