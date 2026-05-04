import { describe, expect, it } from "vitest";
import {
  applyChecklistItemEdit,
  cancelChecklistItemEdit,
  findLiaoranAgent,
  getTaskStateValue,
  getTaskPillVariant,
  isLiaoranAgent,
  parseChecklist,
  startChecklistItemEdit,
  syncChecklistItemEdit,
  type ChecklistItem,
} from "./task-detail.helpers";

const items: ChecklistItem[] = [
  { id: "a", title: "Step one", isCompleted: false },
  { id: "b", title: "Step two", isCompleted: true },
];

describe("Liaoran agent helpers", () => {
  const liaoran = {
    id: "liaoran",
    botConfig: { persona: "liaoran", systemPrompt: "", tools: [] },
  };
  const developer = {
    id: "dev",
    botConfig: { persona: "full-stack-developer", systemPrompt: "", tools: [] },
  };
  const human = { id: "human", botConfig: null };

  it("detects Liaoran agents by persona", () => {
    expect(isLiaoranAgent(liaoran)).toBe(true);
    expect(isLiaoranAgent(developer)).toBe(false);
    expect(isLiaoranAgent(human)).toBe(false);
  });

  it("finds the configured Liaoran agent when one exists", () => {
    expect(findLiaoranAgent([human, developer, liaoran])).toBe(liaoran);
    expect(findLiaoranAgent([human, developer])).toBeUndefined();
  });
});

describe("getTaskStateValue", () => {
  it("maps waiting, someday, reference, done, and archived directly", () => {
    expect(getTaskStateValue({ status: "waiting" })).toBe("waiting");
    expect(getTaskStateValue({ status: "someday" })).toBe("someday");
    expect(getTaskStateValue({ status: "reference" })).toBe("reference");
    expect(getTaskStateValue({ status: "done" })).toBe("done");
    expect(getTaskStateValue({ status: "archived" })).toBe("archived");
  });

  it("maps dated open tasks to scheduled", () => {
    expect(
      getTaskStateValue({
        status: "next",
        dueDate: new Date("2026-05-15T00:00:00Z"),
      }),
    ).toBe("scheduled");
    expect(
      getTaskStateValue({
        status: "in_progress",
        dueDate: new Date("2026-05-10T00:00:00Z"),
      }),
    ).toBe("scheduled");
  });

  it("maps inbox and active open tasks to their user-facing state", () => {
    expect(getTaskStateValue({ status: "inbox" })).toBe("inbox");
    expect(getTaskStateValue({ status: "next" })).toBe("next");
    expect(getTaskStateValue({ status: "blocked" })).toBe("next");
  });
});

describe("getTaskPillVariant", () => {
  it("returns in_progress and blocked directly", () => {
    expect(getTaskPillVariant({ status: "in_progress" })).toBe("in_progress");
    expect(getTaskPillVariant({ status: "blocked" })).toBe("blocked");
  });

  it("delegates to getTaskStateValue for everything else", () => {
    expect(getTaskPillVariant({ status: "inbox" })).toBe("inbox");
    expect(getTaskPillVariant({ status: "next" })).toBe("next");
    expect(getTaskPillVariant({ status: "waiting" })).toBe("waiting");
    expect(getTaskPillVariant({ status: "done" })).toBe("done");
    expect(getTaskPillVariant({ status: "archived" })).toBe("archived");
    expect(
      getTaskPillVariant({
        status: "next",
        dueDate: new Date("2026-05-15T00:00:00Z"),
      }),
    ).toBe("scheduled");
  });
});

describe("parseChecklist", () => {
  it("returns the array if already parsed", () => {
    expect(parseChecklist(items)).toEqual(items);
  });

  it("parses JSON string payloads", () => {
    expect(parseChecklist(JSON.stringify(items))).toEqual(items);
  });

  it("returns empty array for null/undefined/invalid", () => {
    expect(parseChecklist(null)).toEqual([]);
    expect(parseChecklist(undefined)).toEqual([]);
    expect(parseChecklist("")).toEqual([]);
    expect(parseChecklist("{not json}")).toEqual([]);
    expect(parseChecklist('"a string"')).toEqual([]);
  });
});

describe("checklist edit state", () => {
  it("starts editing with the existing item title unless locked", () => {
    expect(startChecklistItemEdit(items[0], false)).toEqual({
      editingItemId: "a",
      editingText: "Step one",
    });
    expect(startChecklistItemEdit(items[0], true)).toEqual(cancelChecklistItemEdit());
  });

  it("cancels editing when locked or the edited item disappears", () => {
    expect(
      syncChecklistItemEdit(items, { editingItemId: "a", editingText: "x" }, true),
    ).toEqual(cancelChecklistItemEdit());
    expect(
      syncChecklistItemEdit(items, { editingItemId: "missing", editingText: "x" }, false),
    ).toEqual(cancelChecklistItemEdit());
  });

  it("preserves edit state when item still exists and unlocked", () => {
    expect(
      syncChecklistItemEdit(items, { editingItemId: "a", editingText: "x" }, false),
    ).toEqual({ editingItemId: "a", editingText: "x" });
  });

  it("applies edit with trimmed title and exits edit mode", () => {
    const { updatedItems, nextState } = applyChecklistItemEdit(items, {
      editingItemId: "a",
      editingText: "  renamed  ",
    });
    expect(updatedItems?.[0].title).toBe("renamed");
    expect(nextState).toEqual(cancelChecklistItemEdit());
  });

  it("does not commit empty text but keeps edit state open", () => {
    const { updatedItems, nextState } = applyChecklistItemEdit(items, {
      editingItemId: "a",
      editingText: "   ",
    });
    expect(updatedItems).toBeNull();
    expect(nextState).toEqual({ editingItemId: "a", editingText: "   " });
  });
});
