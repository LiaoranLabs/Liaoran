import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function read(path: string) {
  return readFileSync(join(root, path), "utf8");
}

describe("TaskLabelsEditor picker", () => {
  it("uses one searchable multi-select picker for labels and contexts", () => {
    const source = read("src/components/task-labels-editor.tsx");

    expect(source).toContain("task.detail.labelPickerPlaceholder");
    expect(source).toContain("task.detail.contextPickerPlaceholder");
    expect(source).toContain("selectedLabels");
    expect(source).toContain("unselectedLabels");
    expect(source).toContain("<Separator className=\"my-1\" />");
    expect(source).toContain("createLabelFromQuery");
    expect(source).toContain("createContextFromQuery");
    expect(source).toContain("commitQuery");
    expect(source).toContain("LABEL_COLOR_OPTIONS");
    expect(source).toContain("createColor");
    expect(source).toContain("useDeleteLabel");
    expect(source).toContain("labels.delete.permanentConfirm");
    expect(source).toContain("Trash2");
    expect(source).not.toContain("<X className");
    expect(source).not.toContain("aria-label={t(copy.remove)}");
    expect(source).not.toContain("task.detail.newLabelPlaceholder");
  });

  it("puts label color choices before the create action", () => {
    const source = read("src/components/task-labels-editor.tsx");
    const panel = source.slice(
      source.indexOf("function CreatePickerPanel"),
      source.indexOf("function PickerRow"),
    );

    const colorPickerIndex = panel.indexOf("{withColor && (");
    const createActionIndex = panel.indexOf("onClick={onCreate}");

    expect(colorPickerIndex).toBeGreaterThan(-1);
    expect(createActionIndex).toBeGreaterThan(-1);
    expect(colorPickerIndex).toBeLessThan(createActionIndex);
  });
});
