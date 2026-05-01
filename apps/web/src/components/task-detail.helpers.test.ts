import { describe, expect, it } from "vitest";
import {
  addContext,
  applyChecklistItemEdit,
  cancelChecklistItemEdit,
  normalizeContext,
  parseChecklist,
  parseContexts,
  removeContext,
  startChecklistItemEdit,
  syncChecklistItemEdit,
  type ChecklistItem,
} from "./task-detail.helpers";

const items: ChecklistItem[] = [
  { id: "a", title: "Step one", isCompleted: false },
  { id: "b", title: "Step two", isCompleted: true },
];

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

describe("contexts helpers", () => {
  it("parseContexts handles arrays, strings, and bad input", () => {
    expect(parseContexts(["@a"])).toEqual(["@a"]);
    expect(parseContexts(JSON.stringify(["@a", "@b"]))).toEqual(["@a", "@b"]);
    expect(parseContexts(JSON.stringify(["legacy"]))).toEqual(["@legacy"]);
    expect(parseContexts(null)).toEqual([]);
    expect(parseContexts("not json")).toEqual([]);
  });

  it("normalizes contexts with single leading @", () => {
    expect(normalizeContext("work")).toBe("@work");
    expect(normalizeContext("@work")).toBe("@work");
    expect(normalizeContext("@@work")).toBe("@work");
    expect(normalizeContext("  @phone  ")).toBe("@phone");
    expect(normalizeContext("")).toBeNull();
    expect(normalizeContext("@@")).toBeNull();
  });

  it("addContext appends without duplicates", () => {
    expect(addContext(["@work"], "phone")).toEqual(["@work", "@phone"]);
    expect(addContext(["@work"], "@work")).toEqual(["@work"]);
    expect(addContext(["@work"], "  ")).toEqual(["@work"]);
  });

  it("removeContext drops the requested item", () => {
    expect(removeContext(["@work", "@phone"], "@work")).toEqual(["@phone"]);
    expect(removeContext(["@work"], "@phone")).toEqual(["@work"]);
  });
});
