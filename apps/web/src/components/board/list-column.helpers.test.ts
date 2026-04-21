import { describe, expect, it } from "vitest";

import { getListEmptyState, hasActiveBoardCardFilters } from "./list-column.helpers";

describe("list column helpers", () => {
  it("detects when any board filter is active", () => {
    expect(hasActiveBoardCardFilters({ search: "", status: "all", assigneeId: "all" })).toBe(false);
    expect(hasActiveBoardCardFilters({ search: "bug", status: "all", assigneeId: "all" })).toBe(true);
    expect(hasActiveBoardCardFilters({ search: "", status: "ready", assigneeId: "all" })).toBe(true);
    expect(hasActiveBoardCardFilters({ search: "", status: "all", assigneeId: "agent-1" })).toBe(true);
  });

  it("returns a minimal empty state for task lists and guidance copy for chat lists", () => {
    expect(getListEmptyState({ listKind: "standard", totalCards: 0, filteredCards: 0, hasActiveFilters: false })).toEqual({
      kind: "empty",
      actionLabelKey: "board.emptyList.task.action",
    });

    expect(getListEmptyState({ listKind: "chat", totalCards: 0, filteredCards: 0, hasActiveFilters: false })).toEqual({
      kind: "empty",
      titleKey: "board.emptyList.chat.title",
      descriptionKey: "board.emptyList.chat.description",
      actionLabelKey: "board.emptyList.chat.action",
    });
  });

  it("returns the filter-empty state only when cards exist but filters hide them", () => {
    expect(getListEmptyState({ listKind: "standard", totalCards: 3, filteredCards: 0, hasActiveFilters: true })).toEqual({
      kind: "filtered",
      titleKey: "board.emptyList.filtered.title",
      descriptionKey: "board.emptyList.filtered.description",
      actionLabelKey: "board.emptyList.filtered.action",
    });
  });

  it("returns null when the list still has visible cards", () => {
    expect(getListEmptyState({ listKind: "standard", totalCards: 3, filteredCards: 1, hasActiveFilters: true })).toBeNull();
  });
});
