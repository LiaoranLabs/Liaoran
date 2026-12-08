import {
  DEFAULT_TASK_FILTER_STATE,
  type TaskFilterState,
} from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import { taskFilterScopeKey } from "../lib/task-owner-filter";
import { getFilters, resetFilters, setFilters } from "./task-filter-store";

describe("task filter state", () => {
  it("retains a selected organization member only in its actor and space", () => {
    const selected = taskFilterScopeKey("person-a", "org-a", "today");
    const personal = taskFilterScopeKey("person-a", "person-a", "today");
    const anotherActor = taskFilterScopeKey("person-b", "org-a", "today");
    setFilters(selected, DEFAULT_TASK_FILTER_STATE, {
      ...DEFAULT_TASK_FILTER_STATE,
      owner: "member:person-b",
    });
    expect(getFilters(selected, DEFAULT_TASK_FILTER_STATE).owner).toEqual(
      ["member:person-b"],
    );
    expect(getFilters(personal, DEFAULT_TASK_FILTER_STATE).owner).toBe("all");
    expect(getFilters(anotherActor, DEFAULT_TASK_FILTER_STATE).owner).toBe(
      "all",
    );
    resetFilters(selected);
    expect(getFilters(selected, DEFAULT_TASK_FILTER_STATE).owner).toBe("all");
  });

  it("preserves multi-owner selections and normalizes legacy values", () => {
    const key = "multiple-owners";
    setFilters(key, DEFAULT_TASK_FILTER_STATE, { ...DEFAULT_TASK_FILTER_STATE, owner: ["mine", "liaoran", "mine"] });
    expect(getFilters(key, DEFAULT_TASK_FILTER_STATE).owner).toEqual(["mine", "liaoran"]);
    setFilters(key, DEFAULT_TASK_FILTER_STATE, { ...DEFAULT_TASK_FILTER_STATE, owner: "all" });
    expect(getFilters(key, DEFAULT_TASK_FILTER_STATE).owner).toEqual([]);
    resetFilters(key);
  });

  it("keeps unassigned through updates and rejects malformed external values", () => {
    const key = "validated-owner";
    setFilters(key, DEFAULT_TASK_FILTER_STATE, {
      ...DEFAULT_TASK_FILTER_STATE,
      owner: "unassigned",
    });
    setFilters(key, DEFAULT_TASK_FILTER_STATE, (previous) => ({
      ...previous,
      search: "shared",
    }));
    expect(getFilters(key, DEFAULT_TASK_FILTER_STATE)).toMatchObject({
      owner: ["unassigned"],
      search: "shared",
    });
    setFilters(key, DEFAULT_TASK_FILTER_STATE, {
      ...DEFAULT_TASK_FILTER_STATE,
      owner: "member:" as TaskFilterState["owner"],
    });
    expect(getFilters(key, DEFAULT_TASK_FILTER_STATE).owner).toEqual([]);
    resetFilters(key);
  });
});
