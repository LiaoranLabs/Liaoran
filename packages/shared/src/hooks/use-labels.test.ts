import test from "node:test";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";

// Initialize JSDOM globals so React can render (same approach as
// use-collections-context.test.ts).
// @ts-expect-error — jsdom ships no types and we don't want to add
// @types/jsdom to the shared package just for one test.
const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
});
const g = globalThis as Record<string, unknown>;
g.window ??= dom.window;
g.document ??= dom.window.document;
g.HTMLElement ??= dom.window.HTMLElement;
g.Element ??= dom.window.Element;
g.Node ??= dom.window.Node;

const React = await import("react");
const { render } = await import("@testing-library/react");
const { CollectionProvider } = await import("./use-collections-context.ts");
const { useLabelTasks, useLabelsWithCounts } = await import("./use-labels.ts");
import type { Label, Task } from "../schemas/index.ts";
import type { Collections } from "./use-collections-context.ts";

function makeFixture(opts: {
  tasks: Partial<Task>[];
  labels: Partial<Label>[];
}) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tasks = createCollection(
    queryCollectionOptions<Task>({
      queryClient: qc,
      queryKey: ["tasks-collection"],
      queryFn: async () => opts.tasks as Task[],
      getKey: (t) => t.id,
    }),
  );
  tasks.startSyncImmediate();
  const labels = createCollection(
    queryCollectionOptions<Label>({
      queryClient: qc,
      queryKey: ["labels-collection"],
      queryFn: async () => opts.labels as Label[],
      getKey: (l) => l.name,
    }),
  );
  labels.startSyncImmediate();
  for (const t of opts.tasks) tasks.utils.writeUpsert(t as Task);
  for (const l of opts.labels) labels.utils.writeUpsert(l as Label);
  const bundle = {
    tasks,
    labels,
    // unused in these tests — supply empty-shaped placeholders
    projects: {} as never,
    sections: {} as never,
    comments: {} as never,
  } as unknown as Collections;
  return { qc, bundle };
}

test("useLabelTasks filters tasksCollection by label name", () => {
  const { bundle } = makeFixture({
    labels: [{ name: "urgent", kind: "label", projectId: null, color: "red" }],
    tasks: [
      {
        id: "t1",
        title: "A",
        status: "next",
        kind: "user",
        labels: [
          { name: "urgent", kind: "label", projectId: null, color: "red" } as Label,
        ],
      } as Task,
      {
        id: "t2",
        title: "B",
        status: "next",
        kind: "user",
        labels: [] as Label[],
      } as Task,
    ],
  });

  let captured: ReturnType<typeof useLabelTasks> | null = null;
  function Probe() {
    captured = useLabelTasks("urgent");
    return null;
  }
  render(
    React.createElement(CollectionProvider, {
      value: bundle,
      children: React.createElement(Probe),
    }),
  );
  const ids = (captured!.data ?? []).map((t) => t.id);
  assert.deepEqual(ids, ["t1"]);
});

test("useLabelsWithCounts derives counts from tasksCollection", () => {
  const { bundle } = makeFixture({
    labels: [
      { name: "urgent", kind: "label", projectId: null, color: "red" },
      { name: "later", kind: "label", projectId: null, color: "gray" },
    ],
    tasks: [
      {
        id: "t1",
        title: "A",
        status: "next",
        kind: "user",
        labels: [
          { name: "urgent", kind: "label", projectId: null } as Label,
        ],
      } as Task,
      {
        id: "t2",
        title: "B",
        status: "next",
        kind: "user",
        labels: [
          { name: "urgent", kind: "label", projectId: null } as Label,
          { name: "later", kind: "label", projectId: null } as Label,
        ],
      } as Task,
      {
        id: "t3",
        title: "C",
        status: "next",
        kind: "user",
        labels: [] as Label[],
      } as Task,
    ],
  });

  let captured: ReturnType<typeof useLabelsWithCounts> | null = null;
  function Probe() {
    captured = useLabelsWithCounts(undefined, "label");
    return null;
  }
  render(
    React.createElement(CollectionProvider, {
      value: bundle,
      children: React.createElement(Probe),
    }),
  );
  const byName = new Map(
    (captured!.data ?? []).map((r) => [r.name, r.taskCount]),
  );
  assert.equal(byName.get("urgent"), 2);
  assert.equal(byName.get("later"), 1);
});

test("useLabelTasks re-derives after tasksCollection mutation", async () => {
  const { bundle } = makeFixture({
    labels: [{ name: "urgent", kind: "label", projectId: null, color: "red" }],
    tasks: [
      {
        id: "t1",
        title: "A",
        status: "next",
        kind: "user",
        labels: [
          { name: "urgent", kind: "label", projectId: null } as Label,
        ],
      } as Task,
    ],
  });

  let captured: ReturnType<typeof useLabelTasks> | null = null;
  function Probe() {
    captured = useLabelTasks("urgent");
    return null;
  }
  const { rerender } = render(
    React.createElement(CollectionProvider, {
      value: bundle,
      children: React.createElement(Probe),
    }),
  );
  assert.deepEqual((captured!.data ?? []).map((t) => t.id), ["t1"]);

  // Add a new urgent task; the live query should pick it up.
  bundle.tasks.utils.writeUpsert({
    id: "t2",
    title: "B",
    status: "next",
    kind: "user",
    labels: [{ name: "urgent", kind: "label", projectId: null } as Label],
  } as Task);
  // Allow microtasks to flush so the live query subscriber re-runs.
  await Promise.resolve();
  rerender(
    React.createElement(CollectionProvider, {
      value: bundle,
      children: React.createElement(Probe),
    }),
  );
  const ids = new Set((captured!.data ?? []).map((t) => t.id));
  assert.ok(ids.has("t1"), "t1 still present after mutation");
  assert.ok(ids.has("t2"), "t2 appeared after writeUpsert");
});
