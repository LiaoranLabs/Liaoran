import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { addToEntityArrayField, insertEntityInto, patchEntityIn, removeEntityFrom, removeFromEntityArrayField, restoreSnapshots } from "./cache-deltas";

interface Item {
  id: string;
  title: string;
  status?: string;
}

describe("insertEntityInto", () => {
  it("prepends to every matching cached list and returns snapshots", () => {
    const qc = new QueryClient();
    qc.setQueryData<Item[]>(["tasks", { status: "inbox" }], [
      { id: "a", title: "old", status: "inbox" },
    ]);
    qc.setQueryData<Item[]>(["tasks", { status: "next" }], [
      { id: "b", title: "next", status: "next" },
    ]);

    const entity: Item = { id: "new", title: "fresh", status: "inbox" };
    const snapshots = insertEntityInto<Item>(qc, {
      predicate: (key) =>
        key[0] === "tasks" &&
        ((key[1] as { status?: string })?.status ?? entity.status) === entity.status,
      entity,
    });

    expect(qc.getQueryData<Item[]>(["tasks", { status: "inbox" }])).toEqual([
      entity,
      { id: "a", title: "old", status: "inbox" },
    ]);
    expect(qc.getQueryData<Item[]>(["tasks", { status: "next" }])).toEqual([
      { id: "b", title: "next", status: "next" },
    ]);
    expect(snapshots).toHaveLength(1);

    restoreSnapshots(qc, snapshots);
    expect(qc.getQueryData<Item[]>(["tasks", { status: "inbox" }])).toEqual([
      { id: "a", title: "old", status: "inbox" },
    ]);
  });

  it("is a no-op when an entity with the same id already exists", () => {
    const qc = new QueryClient();
    const existing: Item = { id: "x", title: "first" };
    qc.setQueryData<Item[]>(["tasks", { status: "inbox" }], [existing]);

    const snapshots = insertEntityInto<Item>(qc, {
      predicate: (key) => key[0] === "tasks",
      entity: { id: "x", title: "duplicate" },
    });

    expect(qc.getQueryData<Item[]>(["tasks", { status: "inbox" }])).toEqual([existing]);
    expect(snapshots).toHaveLength(0);
  });

  it("appends when position is 'append'", () => {
    const qc = new QueryClient();
    qc.setQueryData<Item[]>(["comments", { taskId: "t1" }], [
      { id: "a", title: "old" },
    ]);

    insertEntityInto<Item>(qc, {
      predicate: (key) => key[0] === "comments",
      entity: { id: "new", title: "added" },
      position: "append",
    });

    expect(qc.getQueryData<Item[]>(["comments", { taskId: "t1" }])).toEqual([
      { id: "a", title: "old" },
      { id: "new", title: "added" },
    ]);
  });
});

describe("restoreSnapshots", () => {
  it("restores a single overwritten key back to its captured value", () => {
    const qc = new QueryClient();
    qc.setQueryData(["k1"], "initial");
    qc.setQueryData(["k1"], "overwritten");

    restoreSnapshots(qc, [[["k1"], "initial"]]);

    expect(qc.getQueryData(["k1"])).toBe("initial");
  });

  it("restores multiple keys in a single call", () => {
    const qc = new QueryClient();
    qc.setQueryData(["k1"], "initial-1");
    qc.setQueryData(["k2"], "initial-2");
    qc.setQueryData(["k1"], "overwritten-1");
    qc.setQueryData(["k2"], "overwritten-2");

    restoreSnapshots(qc, [
      [["k1"], "initial-1"],
      [["k2"], "initial-2"],
    ]);

    expect(qc.getQueryData(["k1"])).toBe("initial-1");
    expect(qc.getQueryData(["k2"])).toBe("initial-2");
  });
});

describe("removeEntityFrom", () => {
  it("removes by id from every matching list and snapshots them", () => {
    const qc = new QueryClient();
    qc.setQueryData<Item[]>(["tasks", { status: "inbox" }], [
      { id: "a", title: "keep" },
      { id: "b", title: "remove me" },
    ]);
    qc.setQueryData<Item[]>(["tasks", { status: "next" }], [
      { id: "b", title: "also remove me" },
      { id: "c", title: "keep" },
    ]);

    const snapshots = removeEntityFrom<Item>(qc, {
      predicate: (key) => key[0] === "tasks",
      id: "b",
    });

    expect(qc.getQueryData<Item[]>(["tasks", { status: "inbox" }])).toEqual([
      { id: "a", title: "keep" },
    ]);
    expect(qc.getQueryData<Item[]>(["tasks", { status: "next" }])).toEqual([
      { id: "c", title: "keep" },
    ]);
    expect(snapshots).toHaveLength(2);

    restoreSnapshots(qc, snapshots);
    expect(qc.getQueryData<Item[]>(["tasks", { status: "inbox" }])).toEqual([
      { id: "a", title: "keep" },
      { id: "b", title: "remove me" },
    ]);
    expect(qc.getQueryData<Item[]>(["tasks", { status: "next" }])).toEqual([
      { id: "b", title: "also remove me" },
      { id: "c", title: "keep" },
    ]);
  });

  it("is a no-op when the id is not present", () => {
    const qc = new QueryClient();
    qc.setQueryData<Item[]>(["tasks", { status: "inbox" }], [
      { id: "a", title: "keep" },
    ]);

    const snapshots = removeEntityFrom<Item>(qc, {
      predicate: (key) => key[0] === "tasks",
      id: "ghost",
    });

    expect(qc.getQueryData<Item[]>(["tasks", { status: "inbox" }])).toEqual([
      { id: "a", title: "keep" },
    ]);
    expect(snapshots).toHaveLength(0);
  });
});

describe("patchEntityIn", () => {
  it("patches matching rows in every cached list and the detail query", () => {
    const qc = new QueryClient();
    const original = { id: "t1", title: "old", status: "inbox" };
    qc.setQueryData<Item>(["tasks", "t1"], original);
    qc.setQueryData<Item[]>(["tasks", { status: "inbox" }], [original]);

    const snapshots = patchEntityIn<Item>(qc, {
      listPredicate: (key) => key[0] === "tasks" && typeof key[1] !== "string",
      detailKey: ["tasks", "t1"],
      id: "t1",
      patch: { title: "new title" },
    });

    expect(qc.getQueryData<Item>(["tasks", "t1"])).toEqual({
      id: "t1",
      title: "new title",
      status: "inbox",
    });
    expect(qc.getQueryData<Item[]>(["tasks", { status: "inbox" }])).toEqual([
      { id: "t1", title: "new title", status: "inbox" },
    ]);
    expect(snapshots).toHaveLength(2);

    restoreSnapshots(qc, snapshots);
    expect(qc.getQueryData<Item>(["tasks", "t1"])).toEqual(original);
    expect(qc.getQueryData<Item[]>(["tasks", { status: "inbox" }])).toEqual([original]);
  });

  it("no-ops on rows where the id is absent", () => {
    const qc = new QueryClient();
    qc.setQueryData<Item[]>(["tasks", { status: "next" }], [
      { id: "x", title: "untouched" },
    ]);
    qc.setQueryData<Item>(["tasks", "ghost"], { id: "other", title: "different" });

    const snapshots = patchEntityIn<Item>(qc, {
      listPredicate: (key) => key[0] === "tasks",
      detailKey: ["tasks", "ghost"],
      id: "ghost",
      patch: { title: "won't apply" },
    });

    expect(qc.getQueryData<Item[]>(["tasks", { status: "next" }])).toEqual([
      { id: "x", title: "untouched" },
    ]);
    expect(qc.getQueryData<Item>(["tasks", "ghost"])).toEqual({
      id: "other",
      title: "different",
    });
    expect(snapshots).toHaveLength(0);
  });
});

interface TaskWithLabels extends Item {
  labels?: Array<{ name: string }>;
}

describe("addToEntityArrayField / removeFromEntityArrayField", () => {
  it("appends to the array field on matching rows", () => {
    const qc = new QueryClient();
    qc.setQueryData<TaskWithLabels[]>(["tasks", { status: "inbox" }], [
      { id: "t1", title: "x", labels: [{ name: "old" }] },
    ]);

    addToEntityArrayField<TaskWithLabels, { name: string }>(qc, {
      listPredicate: (key) => key[0] === "tasks",
      detailKey: ["tasks", "t1"],
      id: "t1",
      field: "labels",
      item: { name: "new" },
      matchItem: (a, b) => a.name === b.name,
    });

    expect(
      qc.getQueryData<TaskWithLabels[]>(["tasks", { status: "inbox" }])?.[0].labels,
    ).toEqual([{ name: "old" }, { name: "new" }]);
  });

  it("is a true no-op when the item is already present (no snapshot, same reference)", () => {
    const qc = new QueryClient();
    const initial: TaskWithLabels[] = [
      { id: "t1", title: "x", labels: [{ name: "existing" }] },
    ];
    qc.setQueryData<TaskWithLabels[]>(["tasks", { status: "inbox" }], initial);

    const snapshots = addToEntityArrayField<TaskWithLabels, { name: string }>(qc, {
      listPredicate: (key) => key[0] === "tasks",
      detailKey: ["tasks", "t1"],
      id: "t1",
      field: "labels",
      item: { name: "existing" },
      matchItem: (a, b) => a.name === b.name,
    });

    expect(snapshots).toHaveLength(0);
    // Same object reference — confirms no setQueryData call was issued
    expect(qc.getQueryData<TaskWithLabels[]>(["tasks", { status: "inbox" }])).toBe(initial);
  });

  it("removes from the array field by predicate", () => {
    const qc = new QueryClient();
    qc.setQueryData<TaskWithLabels[]>(["tasks", { status: "inbox" }], [
      { id: "t1", title: "x", labels: [{ name: "keep" }, { name: "drop" }] },
    ]);

    removeFromEntityArrayField<TaskWithLabels, { name: string }>(qc, {
      listPredicate: (key) => key[0] === "tasks",
      detailKey: ["tasks", "t1"],
      id: "t1",
      field: "labels",
      matchItem: (item) => item.name === "drop",
    });

    expect(
      qc.getQueryData<TaskWithLabels[]>(["tasks", { status: "inbox" }])?.[0].labels,
    ).toEqual([{ name: "keep" }]);
  });
});
