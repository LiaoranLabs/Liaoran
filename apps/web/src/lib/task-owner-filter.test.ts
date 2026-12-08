import { ownerFilterForSpace } from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import {
  taskFilterScopeKey,
  taskOwnerFilterOptions,
} from "./task-owner-filter";

const members = [
  { id: "person-a", name: "Alice", email: "alice@example.com" },
  { id: "person-b", name: "Bob", email: "bob@example.com" },
];

function options(
  overrides: Partial<Parameters<typeof taskOwnerFilterOptions>[0]> = {},
) {
  return taskOwnerFilterOptions({
    organization: true,
    owner: "all",
    members,
    currentUserId: "person-a",
    currentUserName: "Alice",
    translate: (key) => (key === "task.owner.self" ? "{name} (you)" : key),
    loading: false,
    ...overrides,
  });
}

describe("space owner filters", () => {
  it("uses the shared schema for stored values", () => {
    expect(ownerFilterForSpace("member:person-b", true)).toBe(
      "member:person-b",
    );
    expect(ownerFilterForSpace("unassigned", true)).toBe("unassigned");
    for (const value of [
      "member:",
      "member:bad\0id",
      `member:${"a".repeat(201)}`,
      "everyone",
      null,
    ]) {
      expect(ownerFilterForSpace(value, true)).toBe("all");
    }
  });

  it("normalizes organization-only filters in a personal space", () => {
    expect(ownerFilterForSpace("member:person-b", false)).toBe("all");
    expect(ownerFilterForSpace("unassigned", false)).toBe("all");
    expect(ownerFilterForSpace("mine", false)).toBe("mine");
    expect(
      options({ organization: false }).options.map((entry) => entry.value),
    ).toEqual(["all", "mine", "liaoran"]);
  });

  it("offers the active roster without duplicating Me", () => {
    const result = options({ owner: "member:person-b" });
    expect(result.options.map((entry) => entry.value)).toEqual([
      "all",
      "unassigned",
      "mine",
      "member:person-b",
      "liaoran",
    ]);
    expect(result.selected[0].label).toBe("Bob");
    expect(options({ owner: "unassigned" }).selected[0].icon).toBe("unassigned");
    expect(options({ owner: "liaoran" }).selected[0].icon).toBe("agent");
    expect(options({ owner: "member:person-a" }).selected[0].label).toBe(
      "Alice (you)",
    );
  });

  it("retains a departed selection with a fallback and an available reset", () => {
    const result = options({ owner: "member:departed" });
    expect(result.selected[0]).toMatchObject({
      value: "member:departed",
      label: "task.owner.membersUnavailable",
      disabled: true,
    });
    expect(
      result.options.find((entry) => entry.value === "all")?.disabled,
    ).not.toBe(true);
    expect(
      options({ owner: "member:departed", loading: true }).selected[0].label,
    ).toBe("common.loading");
  });

  it("retains multiple selections including unavailable members", () => {
    const result = options({ owner: ["mine", "member:departed", "liaoran"] });
    expect(result.selected.map((item) => item.value)).toEqual(["mine", "member:departed", "liaoran"]);
    expect(options({ owner: "all" }).selected).toEqual([]);
  });

  it("keeps cached roster choices available while membership refreshes", () => {
    for (const loading of [true, false]) {
      expect(
        options({ loading }).options.find(
          (entry) => entry.value === "member:person-b",
        )?.disabled,
      ).not.toBe(true);
    }
  });

  it("separates filter state by actor, space, and page without delimiter collisions", () => {
    const keys = [
      taskFilterScopeKey("a", "org", "today"),
      taskFilterScopeKey("b", "org", "today"),
      taskFilterScopeKey("a", "a", "today"),
      taskFilterScopeKey("a", "org", "inbox"),
      taskFilterScopeKey("a:org", "today", ""),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});
