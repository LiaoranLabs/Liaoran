import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { Collection } from "@tanstack/react-db";

import { applyRealtimeUpdate } from "./realtime.ts";
import type { Collections } from "./hooks/use-collections-context.ts";
import type { WsServerMessage } from "./ws-types.ts";
import type {
  CommentWithAuthor,
  Label,
  Section,
  Task,
} from "./schemas/index.ts";
import type { ProjectWithRole } from "./collections/projects.ts";

// Pure-logic tests for applyRealtimeUpdate. No React, no jsdom — these
// exercise the write-through cache utilities directly. The full
// 8-message-type matrix is covered by apps/web's use-ws.test.ts; this
// file is the cross-platform smoke test that the function still wires
// up after the move into the shared package.

interface TestBundle {
  qc: QueryClient;
  collections: Collections;
}

const REF_DATE = new Date("2026-05-20T00:00:00Z");

function makeTask(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: `task ${id}`,
    status: "todo",
    kind: "user",
    createdAt: REF_DATE,
    updatedAt: REF_DATE,
    ...overrides,
  } as Task;
}

function makeSection(id: string, overrides: Partial<Section> = {}): Section {
  return {
    id,
    projectId: "p1",
    title: `section ${id}`,
    description: null,
    orderNum: 0,
    createdAt: REF_DATE,
    updatedAt: REF_DATE,
    ...overrides,
  } as Section;
}

/**
 * Build a real Collections bundle backed by an empty queryFn so the
 * collection accepts writeUpsert/writeUpdate without round-tripping
 * to a server. Seed rows go in via writeUpsert after startSync.
 */
function makeTestCollections(
  seed: { tasks?: Task[]; sections?: Section[] } = {},
): TestBundle {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  function emptyCollection<T extends object>(
    queryKey: string,
    getKey: (row: T) => string,
  ): Collection<T, string> {
    const c = createCollection(
      queryCollectionOptions({
        queryClient: qc,
        queryKey: [queryKey],
        queryFn: async () => [] as T[],
        getKey,
      }),
    );
    c.startSyncImmediate();
    return c as unknown as Collection<T, string>;
  }

  const byId = <T extends { id: string }>(row: T) => row.id;
  const tasks = emptyCollection<Task>("tasks-collection", byId);
  const projects = emptyCollection<ProjectWithRole>(
    "projects-collection",
    byId,
  );
  const sections = emptyCollection<Section>("sections-collection", byId);
  // Labels are keyed by name (their actual DB primary key in this app).
  const labels = emptyCollection<Label>(
    "labels-collection",
    (row) => row.name,
  );
  const comments = emptyCollection<CommentWithAuthor>(
    "comments-collection",
    byId,
  );

  for (const t of seed.tasks ?? []) {
    tasks.utils.writeUpsert(t);
  }
  for (const s of seed.sections ?? []) {
    sections.utils.writeUpsert(s);
  }

  return {
    qc,
    collections: {
      tasks,
      projects,
      sections,
      labels,
      comments,
      loaders: { loadCommentsForTask: async () => {} },
    },
  };
}

test("task.updated writes through to tasks collection", () => {
  const { qc, collections } = makeTestCollections({
    tasks: [makeTask("t1", { title: "old" })],
  });
  const handled = applyRealtimeUpdate(
    { type: "task.updated", task: { id: "t1", title: "new" } },
    { queryClient: qc, collections },
  );
  assert.equal(collections.tasks.get("t1")?.title, "new");
  assert.ok(handled.has("tasks"));
});

test("task.updated falls back to invalidation when task is not in collection", () => {
  const { qc, collections } = makeTestCollections();
  const handled = applyRealtimeUpdate(
    { type: "task.updated", task: { id: "missing", title: "new" } },
    { queryClient: qc, collections },
  );

  assert.equal(collections.tasks.get("missing"), undefined);
  assert.equal(handled.has("tasks"), false);
});

test("section.created writes through to sections collection", () => {
  const { qc, collections } = makeTestCollections();
  const section = makeSection("s1", { title: "memory" });
  const handled = applyRealtimeUpdate(
    { type: "section.created", section },
    { queryClient: qc, collections },
  );
  assert.equal(collections.sections.get("s1")?.title, "memory");
  assert.ok(handled.has("sections"));
});

test("task realtime write-through coerces serialized date fields", () => {
  const { qc, collections } = makeTestCollections({
    tasks: [makeTask("t1", { title: "old" })],
  });
  applyRealtimeUpdate(
    {
      type: "task.updated",
      task: { id: "t1", dueDate: "2026-05-21T12:00:00.000Z" },
    } as unknown as WsServerMessage,
    { queryClient: qc, collections },
  );
  assert.ok(collections.tasks.get("t1")?.dueDate instanceof Date);

  applyRealtimeUpdate(
    {
      type: "task.created",
      task: {
        ...makeTask("t2", { status: "next" }),
        dueDate: "2026-05-22T12:00:00.000Z",
        createdAt: "2026-05-20T00:00:00.000Z",
        updatedAt: "2026-05-20T00:00:00.000Z",
      },
    } as unknown as WsServerMessage,
    { queryClient: qc, collections },
  );
  assert.ok(collections.tasks.get("t2")?.dueDate instanceof Date);
});

test("task realtime write-through coerces serialized task JSON fields", () => {
  const { qc, collections } = makeTestCollections({
    tasks: [makeTask("t1", { title: "old" })],
  });
  applyRealtimeUpdate(
    {
      type: "task.updated",
      task: {
        id: "t1",
        contexts: '["@phone"]',
        attachments: '[{"id":"a1","name":"a.txt"}]',
        recurrence: '{"rule":"daily","strategy":"fluid"}',
      },
    } as unknown as WsServerMessage,
    { queryClient: qc, collections },
  );

  const task = collections.tasks.get("t1");
  assert.deepEqual(task?.contexts, ["@phone"]);
  assert.ok(Array.isArray(task?.attachments));
  assert.equal(task?.recurrence?.rule, "daily");
});

test("workspace.files-changed with no matching project slug falls back to broad invalidate", () => {
  const { qc, collections } = makeTestCollections();
  // Prime the projects-collection cache to an empty list so the slug
  // lookup is a deliberate miss (not just "cache absent").
  qc.setQueryData(["projects-collection"], []);

  // Spy on invalidateQueries so we can assert the broad fallback keys
  // (["project-files"] / ["project-file"]) actually fire. Without this
  // the test would still pass if the fallback branch were deleted.
  const spy = mock.method(qc, "invalidateQueries");

  const handled = applyRealtimeUpdate(
    {
      type: "workspace.files-changed",
      path: "/projects/unknown-slug/notes.md",
      changeType: "update",
      entryType: "file",
    },
    { queryClient: qc, collections },
  );

  // The handled set should declare the workspace-files keys; the
  // project-files broad invalidate is also flagged.
  assert.ok(handled.has("workspace-files"));
  assert.ok(handled.has("workspace-file"));
  assert.ok(handled.has("project-files"));
  assert.ok(handled.has("project-file"));

  // Collect every queryKey passed to invalidateQueries and assert all
  // seven expected invalidations fired. Serialize to JSON so we can
  // compare structurally.
  const invalidatedKeys = spy.mock.calls.map((c: { arguments: unknown[] }) =>
    JSON.stringify(
      (c.arguments[0] as { queryKey?: unknown } | undefined)?.queryKey,
    ),
  );
  const expectedKeys: unknown[][] = [
    ["workspace-files", "/projects/unknown-slug"],
    ["workspace-file", "/projects/unknown-slug/notes.md"],
    ["workspace-glob"],
    ["project-files"],
    ["project-file"],
    ["agent-task-files"],
    ["agent-task-file"],
  ];
  for (const key of expectedKeys) {
    assert.ok(
      invalidatedKeys.includes(JSON.stringify(key)),
      `expected invalidateQueries call with queryKey ${JSON.stringify(key)}, got: ${invalidatedKeys.join(", ")}`,
    );
  }

  spy.mock.restore();
});

test("notification.created is an accepted no-write-through realtime event", () => {
  const { qc, collections } = makeTestCollections();
  const msg: WsServerMessage = {
    type: "notification.created",
    notification: {
      id: "11111111-1111-4111-8111-111111111111",
      kind: "task_reminder",
      taskId: "22222222-2222-4222-8222-222222222222",
      entityId: "task_reminder:dueDate:task-1:2035-06-02T09:00:00.000Z",
      actorId: null,
      payload: {
        title: "Submit report",
        source: "dueDate",
        triggerAt: "2035-06-02T09:00:00.000Z",
      },
      readAt: null,
      dismissedAt: null,
      createdAt: new Date("2035-06-02T09:01:00.000Z"),
    },
  };

  const handled = applyRealtimeUpdate(msg, { queryClient: qc, collections });

  assert.equal(handled.size, 0);
});
