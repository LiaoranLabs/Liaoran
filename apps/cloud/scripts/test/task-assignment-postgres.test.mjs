import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import ts from "typescript";
import { eq } from "drizzle-orm";
import { migratePostgres } from "../lib/postgres-migrations.mjs";
import { createTestDatabase } from "../lib/postgres-test-database.mjs";

const repository = fileURLToPath(new URL("../../../../", import.meta.url));
const cache = new Map();
const shared = {};
function load(path) {
  const absolute = resolve(repository, path);
  const file = [absolute, `${absolute}.ts`, resolve(absolute, "index.ts")].find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  if (!file) throw new Error(`Module missing: ${path}`);
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} };
  cache.set(file, module);
  const require = createRequire(file);
  const output = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("exports", "module", "require", output)(module.exports, module, (name) => {
    if (name === "@liaoran/shared") return shared;
    if (name.startsWith("@liaoran/shared/")) return load(`packages/shared/src/${name.slice("@liaoran/shared/".length)}`);
    if (name.startsWith("@liaoran/sync/")) return load(`packages/sync/src/${name.slice("@liaoran/sync/".length)}/index.ts`);
    if (name.startsWith(".")) return load(resolve(dirname(file), name));
    return require(name);
  });
  return module.exports;
}
cache.set(resolve(repository, "apps/cloud/src/lib/sql-log.ts"), { exports: {
  instrumentPostgresForSqlLog() {}, tracePostgresQuery: (_, __, ___, ____, run) => run(),
} });
cache.set(resolve(repository, "apps/cloud/src/lib/personas.ts"), { exports: { DEFAULT_PERSONAS: {} } });
for (const file of [
  "schemas/index.ts", "constants.ts", "task-reminders.ts", "task-schedule.ts", "recurrence.ts", "task-order.ts",
  "sync/oplog.ts", "sync/entity-sql.ts", "sync/engine/protocol.ts", "comments/pending-author.ts", "task-review.ts",
]) Object.assign(shared, load(`packages/shared/src/${file}`));
const { PostgresStore } = load("apps/cloud/src/db/postgres.ts");
const { createTenantDb } = load("apps/cloud/src/db/index.ts");
const tasks = load("apps/cloud/src/services/task.ts");
const agents = load("apps/cloud/src/services/agent.ts");
const workflow = load("apps/cloud/src/services/task-workflow.ts");
const { executeEntityMutation } = load("apps/cloud/src/sync/mutate.ts");
const { readCanonicalRow, getEntitySyncHead } = load("apps/cloud/src/sync/state.ts");
const handoff = load("apps/cloud/src/services/task-owner-handoff.ts");
const agentTasks = load("apps/cloud/src/services/agent-task.ts");
const tenantSchema = load("apps/cloud/src/db/schema/tenant.ts");
function isolated(path, mocks) {
  const file = resolve(repository, path);
  const module = { exports: {} };
  const output = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("exports", "module", "require", output)(module.exports, module, (name) => mocks[name] ?? {});
  return module.exports;
}
const trigger = { event: "task.created", enabled: true };
const recurrence = { rule: "interval", intervalMinutes: 60, strategy: "fluid" };
const invalidAssignee = (error) => error.code === "invalid_task_assignee";

test("organization task assignment validates real members and preserves human scheduling", async (t) => {
  const fixture = await createTestDatabase();
  try {
    await migratePostgres({ connectionString: fixture.connectionString });
    const binding = { connectionString: fixture.connectionString };
    const globalSql = new PostgresStore(binding).sql;
    const people = Object.fromEntries(["owner", "editor", "viewer", "outsider", "departed", "deleting"].map((name) => [name, crypto.randomUUID()]));
    for (const [name, id] of Object.entries(people))
      await globalSql.exec(`INSERT INTO "user" (id, email, name, created_at, updated_at) VALUES ($1, $2, $3, now(), now())`, id, `${name}@example.test`, name);
    const tenantId = crypto.randomUUID();
    const otherTenantId = crypto.randomUUID();
    for (const id of [tenantId, otherTenantId])
      await globalSql.exec(`INSERT INTO "user" (id, kind, email, owner_user_id, name, created_at, updated_at) VALUES ($1, 'organization', NULL, $2, 'Team', now(), now())`, id, people.owner);
    for (const [name, id] of Object.entries(people).filter(([name]) => !["outsider", "departed"].includes(name)))
      await globalSql.exec(`INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES ($1, $2, $3, now())`, tenantId, id, name === "viewer" ? "viewer" : "editor");
    await globalSql.exec(`UPDATE "user" SET deletion_requested_at = now() WHERE id = $1`, people.deleting);
    const storage = new PostgresStore(binding, tenantId);
    const db = createTenantDb(storage, async () => {});
    const personalStorage = new PostgresStore(binding, people.owner);
    const personalDb = createTenantDb(personalStorage, async () => {});
    const botId = crypto.randomUUID();
    const foreignBotId = crypto.randomUUID();
    for (const [id, botConfig] of [...Object.values(people).map((id) => [id, null]), [botId, "{}"]])
      await storage.sql.exec(`INSERT INTO agents (id, name, bot_config) VALUES ($1, 'Assignee', $2)`, id, botConfig);
    await storage.sql.exec(`UPDATE agents SET bot_config = '{}' WHERE id = $1`, people.outsider);
    await storage.sql.exec(`INSERT INTO agents (id, name, bot_config) VALUES ($1, 'Virtual identity', '{}')`, tenantId);
    await new PostgresStore(binding, otherTenantId).sql.exec(`INSERT INTO agents (id, name, bot_config) VALUES ($1, 'Other bot', '{}')`, foreignBotId);
    const rejectedTargets = [people.outsider, people.departed, people.deleting, tenantId, otherTenantId, foreignBotId, crypto.randomUUID()];
    let task;
    await t.test("service creation defaults only omitted organization assignees to the verified creator", async () => {
      task = await tasks.createTask(db, { title: "Created by editor" }, { actorUserId: people.editor });
      assert.equal(task.assigneeId, people.editor);
      const [participant] = await storage.sql.exec(`SELECT user_id FROM task_members WHERE task_id = $1`, task.id);
      assert.equal(participant.user_id, people.editor);
      const unassigned = await tasks.createTask(db, { title: "Explicitly unassigned", assigneeId: null }, { actorUserId: people.editor });
      assert.equal(unassigned.assigneeId, null);
      const personal = await tasks.createTask(personalDb, { title: "Personal default" }, { actorUserId: people.owner });
      assert.equal(personal.assigneeId, null);
      const arbitrary = await tasks.createTask(personalDb, { title: "Personal legacy assignee", assigneeId: people.outsider });
      assert.equal(arbitrary.assigneeId, people.outsider);
    });
    await t.test("service writes accept viewers and tenant bots while rejecting foreign and stale identities atomically", async () => {
      await tasks.updateTask(db, task.id, { assigneeId: people.viewer });
      assert.equal((await tasks.getTask(db, task.id)).assigneeId, people.viewer);
      const head = await getEntitySyncHead(storage.sql);
      for (const assigneeId of rejectedTargets) {
        await assert.rejects(() => tasks.updateTask(db, task.id, { assigneeId, title: "Must roll back" }), invalidAssignee);
        const id = crypto.randomUUID();
        await assert.rejects(() => tasks.createTask(db, { id, title: "Invalid create", assigneeId }), invalidAssignee);
        assert.equal(await tasks.getTask(db, id), null);
      }
      assert.equal((await tasks.getTask(db, task.id)).title, "Created by editor");
      assert.equal(await getEntitySyncHead(storage.sql), head);
      await tasks.updateTask(db, task.id, { assigneeId: botId });
      assert.equal((await tasks.getTask(db, task.id)).assigneeId, botId);
    });
    await t.test("bot to human reassignment clears event triggers and preserves reminder and recurrence fields", async () => {
      await tasks.updateTask(db, task.id, {
        assigneeId: botId, trigger, dueDate: new Date("2026-12-01T00:00:00Z"), time: "09:30", timezone: "Asia/Singapore", recurrence,
      });
      await storage.sql.exec(`UPDATE tasks SET alarm_enabled = 1 WHERE id = $1`, task.id);
      await tasks.updateTask(db, task.id, { assigneeId: people.viewer });
      const current = await tasks.getTask(db, task.id);
      assert.equal(current.trigger, null);
      assert.equal(current.dueDate, "2026-12-01T00:00:00.000Z");
      assert.equal(current.time, "09:30");
      assert.equal(current.timezone, "Asia/Singapore");
      assert.deepEqual(current.recurrence, recurrence);
      assert.equal(current.alarmEnabled, true);
      const [change] = await storage.sql.exec(`SELECT document FROM sync_entity_changes WHERE entity = 'tasks' AND record_id = $1 ORDER BY position DESC LIMIT 1`, task.id);
      assert.equal(change.document.trigger, null);
      assert.equal(change.document.time, "09:30");
      assert.equal(change.document.alarmEnabled, 1);
      assert.equal(change.document.recurrence, JSON.stringify(recurrence));
      assert.equal(await agents.getAgentUser(db, people.viewer), null);
      const queued = await workflow.queueAgentTaskForTask(db, { taskId: task.id, agentId: people.viewer });
      assert.equal(queued.ok, false);
      assert.equal(queued.reason, "agent_not_found");
      assert.equal((await storage.sql.exec(`SELECT id FROM agent_tasks`)).length, 0);
    });
    const mutation = (action, id, payload) => ({
      batchId: crypto.randomUUID(), transactions: [{ clientId: "assignment-test", clientTxId: crypto.randomUUID(), modelName: "tasks", modelId: id, action, payload }],
    });
    const mutate = (request) => executeEntityMutation({ storage, actorUserId: people.editor, request });
    await t.test("offline canonical validation rolls back invalid assignments and entire atomic groups", async () => {
      for (const assigneeId of rejectedTargets)
        await assert.rejects(() => mutate(mutation("UPDATE", task.id, { assigneeId })), (error) => invalidAssignee(error) && error.status === 422);
      const row = await readCanonicalRow(storage.sql, "tasks", [task.id]);
      for (const assigneeId of rejectedTargets) {
        const id = crypto.randomUUID();
        await assert.rejects(() => mutate(mutation("INSERT", id, { ...row, id, assigneeId })), invalidAssignee);
        assert.equal(await tasks.getTask(db, id), null);
      }
      const insertedId = crypto.randomUUID();
      const inserted = { ...row, id: insertedId, title: "Offline creator" };
      delete inserted.assigneeId;
      await mutate(mutation("INSERT", insertedId, inserted));
      assert.equal((await tasks.getTask(db, insertedId)).assigneeId, people.editor);
      await mutate(mutation("UPDATE", insertedId, { assigneeId: botId, trigger: JSON.stringify(trigger) }));
      await mutate(mutation("UPDATE", insertedId, { assigneeId: people.viewer }));
      const human = await tasks.getTask(db, insertedId);
      const [participant] = await storage.sql.exec(`SELECT user_id FROM task_members WHERE task_id = $1`, insertedId);
      assert.equal(participant.user_id, people.editor);
      assert.equal(human.trigger, null);
      assert.equal(human.time, "09:30");
      assert.equal(human.alarmEnabled, true);
      assert.deepEqual(human.recurrence, recurrence);
      const [change] = await storage.sql.exec(`SELECT document FROM sync_entity_changes WHERE entity = 'tasks' AND record_id = $1 ORDER BY position DESC LIMIT 1`, insertedId);
      assert.equal(change.document.trigger, null);
      assert.equal(change.document.time, "09:30");
      assert.equal(change.document.alarmEnabled, 1);
      assert.equal(change.document.recurrence, JSON.stringify(recurrence));
      const request = mutation("UPDATE", insertedId, { title: "Must not commit" });
      request.transactions.push({ ...request.transactions[0], clientTxId: crypto.randomUUID(), payload: { assigneeId: people.outsider } });
      const head = await getEntitySyncHead(storage.sql);
      await assert.rejects(() => mutate(request), invalidAssignee);
      assert.equal((await tasks.getTask(db, insertedId)).title, "Offline creator");
      assert.equal(await getEntitySyncHead(storage.sql), head);
      const nullId = crypto.randomUUID();
      await mutate(mutation("INSERT", nullId, { ...row, id: nullId, assigneeId: null }));
      assert.equal((await tasks.getTask(db, nullId)).assigneeId, null);
      const personalId = crypto.randomUUID();
      await executeEntityMutation({ storage: personalStorage, actorUserId: people.owner,
        request: mutation("INSERT", personalId, { ...row, id: personalId, assigneeId: people.outsider }) });
      assert.equal((await tasks.getTask(personalDb, personalId)).assigneeId, people.outsider);
    });
    await t.test("membership removal rejects stale human agents and bot execution remains available", async () => {
      await globalSql.exec(`DELETE FROM organization_members WHERE organization_id = $1 AND user_id = $2`, tenantId, people.viewer);
      await assert.rejects(() => tasks.updateTask(db, task.id, { assigneeId: people.viewer }), invalidAssignee);
      await assert.rejects(() => mutate(mutation("UPDATE", task.id, { assigneeId: people.viewer })), invalidAssignee);
      const botTask = await tasks.createTask(db, { title: "Bot task", assigneeId: botId });
      assert.ok(await agents.getAgentUser(db, botId));
      assert.equal((await workflow.queueAgentTaskForTask(db, { taskId: botTask.id, agentId: botId })).ok, true);
    });
    await t.test("requeues a parent while an agent-created subtask is unfinished", async () => {
      const parent = await tasks.createTask(db, {
        title: "Create follow-up work",
        assigneeId: botId,
      });
      const params = { taskId: parent.id, agentId: botId };
      const first = await workflow.queueAgentTaskForTask(db, params);
      assert.equal(first.ok, true);
      await agentTasks.markAgentTaskRunning(db, first.taskId);
      const child = await tasks.createTask(
        db,
        { title: "Agent follow-up", parentTaskId: parent.id },
        { actor: "agent", agentTaskId: first.taskId },
      );
      assert.equal(await agentTasks.completeAgentTask(db, first.taskId), true);

      const rerun = await workflow.queueAgentTaskForTask(db, params);
      assert.deepEqual(rerun, first);
      assert.equal((await agentTasks.getAgentTask(db, rerun.taskId)).status, "pending");
      const remainingChild = await tasks.getTask(db, child.id);
      assert.equal(remainingChild.parentTaskId, parent.id);
      assert.equal(remainingChild.status, "inbox");

      const duplicate = await workflow.queueAgentTaskForTask(db, params);
      assert.equal(duplicate.ok, false);
      assert.equal(duplicate.reason, "task_has_active_task");
    });
    await t.test("committed human ownership stops actual bot runtime, protects late writes and retries cleanup without reusing the run", async () => {
      const values = new Map();
      const pending = [];
      const aborted = [];
      const drained = [];
      let alarm;
      let failCleanup = true;
      const runtimeInstances = new Map();
      const storageApi = {
        get: async (key) => values.get(key),
        put: async (key, value) => { values.set(key, value); },
        delete: async (keys) => { for (const key of Array.isArray(keys) ? keys : [keys]) values.delete(key); },
        list: async ({ prefix }) => new Map([...values].filter(([key]) => key.startsWith(prefix))),
        getAlarm: async () => alarm ?? null,
        setAlarm: async (at) => { alarm = Number(at); },
        deleteAlarm: async () => { alarm = undefined; },
      };
      const { UserScheduler } = isolated("apps/cloud/src/scheduling/user-scheduler.ts", {
        "@liaoran/shared": shared,
        "../services/task-owner-handoff": handoff,
      });
      class SchedulerFixture {
        constructor(ctx) {
          this.ctx = ctx;
          this.receipts = { list: async () => [] };
          this.taskEvents = { list: async () => [] };
          this.watchdogAt = null;
        }
        async restoreAlarm() {}
        async recordTaskEvents() {}
        async listReminders() { return []; }
        async listCappedDispatches() { return []; }
        async reconcileChangedTasks() { return UserScheduler.prototype.rearmAlarm.call(this); }
        async alarm() { return this.reconcileChangedTasks(); }
      }
      const { LiaoranTaskAgent } = isolated("apps/cloud/src/agent/liaoran-task-agent.ts", {
        "@cloudflare/think": { Think: class {} },
        "@liaoran/shared": shared,
        "../services/task-owner-handoff": handoff,
        "../services/agent-task": agentTasks,
        "../services/agent-dispatch": { readTaskAiMode: async () => "low" },
        "./plan-gated-tools": { PLAN_GATED_TOOLS: {} },
        "./liaoran-sub-agent": { LiaoranSubAgent: class {} },
        "../lib/log": { log: { info() {}, warn() {} }, errorMessage: String },
        "../db": { getTenantDb: async (id, _, options) => createTenantDb(new PostgresStore(binding, id), async () => {}, options?.agentTaskId) },
      });
      const { LiaoranSubAgent } = isolated("apps/cloud/src/agent/liaoran-sub-agent.ts", {
        "@cloudflare/think": { Think: class {} },
        "../services/task-owner-handoff": handoff,
        "./plan-gated-tools": { PLAN_GATED_TOOLS: {} },
      });
      const { UserData } = isolated("apps/cloud/src/user-data.ts", {
        "@liaoran/shared": shared,
        "cloudflare:workers": { DurableObject: class { constructor(ctx, env) { this.ctx = ctx; this.env = env; } } },
        agents: { getAgentByName: async (_, id) => {
          assert.equal(storage.inTransaction, false);
          const instance = runtimeInstances.get(id);
          assert.ok(instance, `Unexpected runtime abort: ${id}`);
          return instance;
        } },
        "./db": { createTenantDb },
        "./db/postgres": { PostgresStore },
        "./lib/log": { log: { warn() {} }, errorMessage: String },
        "./services/task-owner-handoff": handoff,
        "./scheduling/user-scheduler": { UserScheduler: SchedulerFixture },
        "./sync/metadata": load("apps/cloud/src/sync/metadata.ts"),
        "./sync/user-data": load("apps/cloud/src/sync/user-data.ts"),
      });
      const instance = new UserData({
        id: { equals: (id) => id === tenantId },
        storage: storageApi,
        getWebSockets: () => [],
        blockConcurrencyWhile: (run) => run(),
        waitUntil: (promise) => { pending.push(promise); },
      }, { HYPERDRIVE: binding, UserData: { idFromName: (id) => id }, LiaoranTaskAgent: {} });
      const runtimeDb = createTenantDb(storage, (effects) => instance.afterEntityWrite(tenantId, effects));
      const source = await tasks.createTask(db, { title: "Running bot task", assigneeId: botId, trigger });
      const unrelated = await tasks.createTask(db, { title: "Other running task", assigneeId: botId });
      const old = await workflow.queueAgentTaskForTask(db, { taskId: source.id, agentId: botId });
      const other = await workflow.queueAgentTaskForTask(db, { taskId: unrelated.id, agentId: botId });
      assert.equal(old.ok, true);
      assert.equal(other.ok, true);
      await agentTasks.markAgentTaskRunning(db, old.taskId);
      const meta = { userId: tenantId, agentTaskId: old.taskId, agentId: botId, taskId: source.id, kind: "task" };
      const guardedDb = createTenantDb(storage, async () => {}, old.taskId);
      const runtime = Object.assign(Object.create(LiaoranTaskAgent.prototype), {
        name: old.taskId, ctx: { storage: { get: async () => meta, list: async () => new Map() }, waitUntil: (promise) => pending.push(promise) },
        env: {}, turnDb: guardedDb, turnMeta: meta,
        cancelAllChats: () => aborted.push(old.taskId),
        listSubmissions: async () => { if (failCleanup) throw new Error("Temporary queue failure"); return [{ submissionId: "old-submission" }]; },
        cancelSubmission: async (id) => { drained.push(id); },
        sql: () => [],
      });
      runtimeInstances.set(old.taskId, runtime);
      await tasks.updateTask(runtimeDb, source.id, { assigneeId: people.editor });
      await Promise.all(pending.splice(0));
      assert.deepEqual(aborted, [old.taskId]);
      assert.deepEqual(await workflow.listActiveTasksForTask(db, source.id), []);
      assert.equal((await agentTasks.getAgentTask(db, old.taskId)).status, "stopped");
      assert.equal((await agentTasks.getAgentTask(db, old.taskId)).error, handoff.TASK_OWNER_CANCELLATION_PENDING);
      assert.equal((await agentTasks.getAgentTask(db, other.taskId)).status, "pending");
      const retryAt = values.get(handoff.TASK_OWNER_CANCELLATION_RETRY_AT_KEY);
      assert.ok(retryAt >= Date.now());
      await instance.scheduler.reconcileChangedTasks();
      assert.equal(alarm, retryAt);
      await assert.rejects(() => tasks.updateTask(guardedDb, source.id, { title: "Late bot overwrite" }), handoff.TaskOwnerHandoffError);
      await assert.rejects(() => tasks.createTask(guardedDb, { title: "Late task create" }), handoff.TaskOwnerHandoffError);
      await assert.rejects(() => runtime.beforeTurn({}), handoff.TaskOwnerHandoffError);
      assert.equal(await agentTasks.markAgentTaskRunning(db, old.taskId), null);
      assert.equal(await agentTasks.completeAgentTask(db, old.taskId), false);
      assert.equal(await agentTasks.failAgentTask(db, old.taskId, "Late failed callback"), false);
      await agentTasks.stopAgentTask(db, old.taskId);
      assert.equal((await agentTasks.getAgentTask(db, old.taskId)).error, handoff.TASK_OWNER_CANCELLATION_PENDING);
      await runtime.onChatResponse({ status: "error", error: "Late failure", message: { parts: [] } });
      await Promise.all(pending.splice(0));
      const decision = await runtime.beforeToolCall({ toolName: "task_update" });
      assert.equal(decision.action, "block");
      const child = Object.assign(Object.create(LiaoranSubAgent.prototype), {
        subDb: guardedDb, subMeta: { parentAgentTaskId: old.taskId }, cancelAllChats: () => drained.push("child-stopped"),
      });
      assert.equal((await child.beforeToolCall({ toolName: "workspace_write" })).action, "block");
      assert.ok(drained.includes("child-stopped"));
      await guardedDb.update(tenantSchema.agentTasks).set({ settledCost: 0.25 }).where(eq(tenantSchema.agentTasks.id, old.taskId));
      assert.equal((await agentTasks.getAgentTask(db, old.taskId)).settledCost, 0.25);
      await tasks.updateTask(db, source.id, { assigneeId: botId });
      const replacement = await workflow.queueAgentTaskForTask(db, { taskId: source.id, agentId: botId });
      assert.equal(replacement.ok, true);
      assert.notEqual(replacement.taskId, old.taskId);
      failCleanup = false;
      await instance.alarm();
      await Promise.all(pending.splice(0));
      assert.equal((await agentTasks.getAgentTask(db, old.taskId)).error, handoff.TASK_OWNER_CANCELLATION_COMPLETE);
      assert.equal(values.has(handoff.TASK_OWNER_CANCELLATION_RETRY_AT_KEY), false);
      assert.equal((await agentTasks.getAgentTask(db, replacement.taskId)).status, "pending");
      assert.ok(drained.includes("old-submission"));
      assert.equal((await tasks.getTask(db, source.id)).title, "Running bot task");

      const beforeRollback = aborted.length;
      await assert.rejects(() => tasks.updateTask(runtimeDb, source.id, { assigneeId: people.outsider }), invalidAssignee);
      assert.equal((await agentTasks.getAgentTask(db, replacement.taskId)).status, "pending");
      assert.equal(aborted.length, beforeRollback);
      const invalid = mutation("UPDATE", source.id, { assigneeId: people.editor });
      invalid.transactions.push({ ...invalid.transactions[0], clientTxId: crypto.randomUUID(), payload: { assigneeId: people.outsider } });
      await assert.rejects(() => mutate(invalid), invalidAssignee);
      assert.equal((await agentTasks.getAgentTask(db, replacement.taskId)).status, "pending");
      assert.equal((await agentTasks.getAgentTask(db, replacement.taskId)).error, null);
      assert.equal((await tasks.getTask(db, source.id)).assigneeId, botId);
      assert.equal(aborted.length, beforeRollback);

      const returnedOwner = mutation("UPDATE", source.id, { assigneeId: people.editor });
      returnedOwner.transactions.push({ ...returnedOwner.transactions[0], clientTxId: crypto.randomUUID(), payload: { assigneeId: botId } });
      const net = await mutate(returnedOwner);
      await instance.afterEntityWrite(tenantId, net);
      await Promise.all(pending.splice(0));
      assert.equal(aborted.length, beforeRollback);
      assert.equal((await agentTasks.getAgentTask(db, replacement.taskId)).status, "pending");

      await runtimeDb.writeEntities([
        { entity: "tasks", statement: (tx) => tx.update(tenantSchema.tasks).set({ assigneeId: people.editor }).where(eq(tenantSchema.tasks.id, source.id)).returning() },
        { entity: "tasks", statement: (tx) => tx.update(tenantSchema.tasks).set({ assigneeId: botId }).where(eq(tenantSchema.tasks.id, source.id)).returning() },
      ]);
      await Promise.all(pending.splice(0));
      assert.equal(aborted.length, beforeRollback);
      assert.equal((await agentTasks.getAgentTask(db, replacement.taskId)).status, "pending");

      let releaseAbort;
      const abortPaused = new Promise((resolve) => { releaseAbort = resolve; });
      const replacementMeta = { ...meta, agentTaskId: replacement.taskId };
      const replacementDb = createTenantDb(storage, async () => {}, replacement.taskId);
      const replacementRuntime = Object.assign(Object.create(LiaoranTaskAgent.prototype), {
        ...runtime, name: replacement.taskId, turnMeta: replacementMeta, turnDb: replacementDb,
        ctx: { storage: { get: async () => replacementMeta, list: async () => new Map() }, waitUntil: (promise) => pending.push(promise) },
        cancelAllChats: () => aborted.push(replacement.taskId),
        cancelSubmission: async () => { await abortPaused; },
      });
      runtimeInstances.set(replacement.taskId, replacementRuntime);
      const committed = await mutate(mutation("UPDATE", source.id, { assigneeId: null }));
      await instance.afterEntityWrite(tenantId, committed);
      assert.equal((await tasks.getTask(db, source.id)).assigneeId, null);
      assert.equal((await agentTasks.getAgentTask(db, replacement.taskId)).status, "stopped");
      assert.equal((await agentTasks.getAgentTask(db, replacement.taskId)).error, handoff.TASK_OWNER_CANCELLATION_PENDING);
      await assert.rejects(() => tasks.updateTask(replacementDb, source.id, { title: "Already executing tool" }), handoff.TaskOwnerHandoffError);
      releaseAbort();
      await Promise.all(pending.splice(0));
      assert.equal((await agentTasks.getAgentTask(db, replacement.taskId)).error, handoff.TASK_OWNER_CANCELLATION_COMPLETE);
      assert.equal((await agentTasks.getAgentTask(db, other.taskId)).status, "pending");

      const humanTask = await tasks.createTask(db, { title: "Human task with explicit mention", assigneeId: people.editor });
      const mentioned = await workflow.queueAgentTaskForTask(db, { taskId: humanTask.id, agentId: botId, triggerCommentId: crypto.randomUUID() });
      assert.equal(mentioned.ok, true);
      await tasks.updateTask(runtimeDb, humanTask.id, { description: "Ordinary edit keeps mentioned work" });
      await Promise.all(pending.splice(0));
      assert.equal((await agentTasks.getAgentTask(db, mentioned.taskId)).status, "pending");

      const recurring = await tasks.createTask(db, { title: "Completed run deferred recurrence", assigneeId: people.editor, recurrence, dueDate: new Date("2026-01-01T00:00:00Z") });
      assert.equal(await workflow.rollRecurrenceAfterExecutionRun(db, { taskId: recurring.id, agentId: botId }), null);
      assert.equal((await tasks.getTask(db, recurring.id)).dueDate, "2026-01-01T00:00:00.000Z");
      const originalWrite = db.writeEntities;
      db.writeEntities = async function (entries) {
        db.writeEntities = originalWrite;
        await tasks.updateTask(db, recurring.id, { assigneeId: people.editor });
        return originalWrite.call(this, entries);
      };
      await storage.sql.exec(`UPDATE tasks SET assignee_id = $2 WHERE id = $1`, recurring.id, botId);
      assert.equal(await workflow.rollRecurrenceAfterExecutionRun(db, { taskId: recurring.id, agentId: botId }), null);
      assert.equal((await tasks.getTask(db, recurring.id)).dueDate, "2026-01-01T00:00:00.000Z");
    });

    await t.test("task Energy selects the model for dispatch and parent and child usage", async () => {
      const providers = load("apps/cloud/src/lib/ai-providers.ts");
      const { checkModelPricing } = load("apps/cloud/src/lib/ai-provider/pricing/store.ts");
      const { resolveUsageCost } = load("apps/cloud/src/lib/ai-provider/usage-cost.ts");
      const receipts = [];
      const billing = {
        async assertCanStartAi(env, _userId, _db, _now, mode) {
          const { model, reason } = await checkModelPricing(env, mode);
          if (reason) throw new Error(`${model}: ${reason}`);
        },
        async persistStepUsage(_db, _runId, step, _tag, env, mode) {
          receipts.push(await resolveUsageCost(env, { mode, usage: step.usage }));
        },
      };
      const dispatches = [];
      const { startAgentExecutionRun, readTaskAiMode } = isolated("apps/cloud/src/services/agent-dispatch.ts", {
        agents: { getAgentByName: async () => ({ startTask: async (input) => dispatches.push(input) }) },
        "drizzle-orm": { eq },
        "../db/schema/tenant": tenantSchema,
        "../lib/ai-provider/types": load("apps/cloud/src/lib/ai-provider/types.ts"),
        "../lib/ai-providers": providers,
        "../lib/billing/ai-usage": billing,
        "./agent": agents,
        "./task-workflow": workflow,
      });
      const agentDependencies = {
        "../services/agent-dispatch": { readTaskAiMode },
        "@cloudflare/think": { Think: class {} },
        "../lib/ai-providers": providers,
        "../lib/billing/ai-usage": billing,
        "./scheduled-automation": { shouldSettleTaskStep: () => false },
      };
      const { LiaoranTaskAgent } = isolated("apps/cloud/src/agent/liaoran-task-agent.ts", agentDependencies);
      const { LiaoranSubAgent } = isolated("apps/cloud/src/agent/liaoran-sub-agent.ts", agentDependencies);
      const modelBinding = (mode) => ({
        provider: "custom", model: `${mode}-model`, baseUrl: "https://provider.example/v1", apiKey: "test-key",
      });
      const levels = ["low", "medium", "high"];
      const bindings = Object.fromEntries(levels.map((mode) => [mode, modelBinding(mode)]));
      const makeEnv = (config) => ({ HYPERDRIVE: binding, AI_PROVIDER: JSON.stringify(config) });
      const env = makeEnv(bindings);
      const create = (energyLevel) => tasks.createTask(db, { title: "Choose model", assigneeId: botId, energyLevel });
      const dispatch = (config, task) => startAgentExecutionRun(config, db, {
        userId: tenantId, agentId: botId, taskId: task.id, brief: "Do the task",
      });
      const highTask = await create("high");
      await assert.rejects(dispatch(env, highTask), /high-model: missing_model_price/);
      assert.deepEqual(await workflow.listActiveTasksForTask(db, highTask.id), []);

      for (const [index, mode] of levels.entries()) {
        const { model } = bindings[mode];
        await globalSql.exec(
          "INSERT INTO ai_models (provider, model, source, pricing, fetched_at) VALUES ('custom', $1, 'custom', $2, now()::text)",
          model, { endpoints: [{ provider: "test", tag: "test", models: [model], rates: { input: index + 1, output: 0 } }] },
        );
      }
      for (const level of [...levels, null]) {
        const mode = level ?? "low";
        const { model } = bindings[mode];
        const task = level === "high" ? highTask : await create(level);
        assert.equal((await dispatch(env, task)).ok, true);
        const run = dispatches.at(-1);
        assert.equal(run.aiMode, mode);
        assert.equal(run.model, model);
        const parent = Object.assign(Object.create(LiaoranTaskAgent.prototype), { env, turnMeta: run, turnDb: db });
        const child = Object.assign(Object.create(LiaoranSubAgent.prototype), {
          env, subMeta: { ...run, parentAgentTaskId: run.agentTaskId }, subDb: db,
        });
        for (const runtime of [parent, child]) {
          assert.equal(runtime.getModel().modelId, model);
          await runtime.onStepFinish({ usage: { inputTokens: 1_000_000, outputTokens: 0 } });
          const receipt = receipts.at(-1);
          assert.deepEqual([receipt.mode, receipt.model, receipt.totalUsd], [mode, model, levels.indexOf(mode) + 1]);
        }
        if (level === "low") {
          const first = await parent.beforeStep();
          await tasks.updateTask(db, task.id, { energyLevel: "high" });
          const second = await parent.beforeStep();
          assert.equal(first.model.modelId, "low-model");
          assert.equal(second.model.modelId, "high-model");
          await parent.onStepFinish({ usage: { inputTokens: 1_000_000, outputTokens: 0 } });
          assert.equal(receipts.at(-1).mode, "high");
          await tasks.updateTask(db, task.id, { energyLevel: null });
          assert.equal((await parent.beforeStep()).model.modelId, "low-model");
        }
      }

      const legacy = makeEnv({ normal: bindings.low, energy: bindings.high });
      const nested = makeEnv({ normal: bindings.high, energy: bindings });
      assert.equal(providers.serverConfiguredModel(legacy, "high").modelId, "high-model");
      assert.equal(providers.serverConfiguredModel(nested).modelId, "low-model");
      assert.equal(providers.serverConfiguredModel(nested, "medium").modelId, "medium-model");
      for (const fallback of [legacy, makeEnv({ low: bindings.low, high: bindings.high })]) {
        assert.equal((await dispatch(fallback, await create("medium"))).ok, true);
        assert.equal(dispatches.at(-1).aiMode, "low");
      }

      const savedRun = { ...dispatches.at(-1), aiMode: "normal" };
      const runtime = Object.assign(Object.create(LiaoranTaskAgent.prototype), { env, turnMeta: savedRun, turnDb: db });
      assert.equal(runtime.getModel().modelId, "low-model");
      await runtime.onStepFinish({ usage: { inputTokens: 1_000_000, outputTokens: 0 } });
      assert.equal(receipts.at(-1).mode, "low");
    });
  } finally {
    await fixture.drop();
  }
});

// Exercise the request boundary without requiring a PostgreSQL fixture.
test("task energy changes apply only to subsequent model steps", async () => {
  let energy = "low";
  const checked = [];
  const { LiaoranTaskAgent } = isolated("apps/cloud/src/agent/liaoran-task-agent.ts", {
    "@cloudflare/think": { Think: class {} },
    "../services/agent-dispatch": { readTaskAiMode: async () => energy ?? "low" },
    "../lib/ai-providers": { serverConfiguredModel: (_, mode) => ({ modelId: mode }) },
    "../lib/billing/ai-usage": { assertCanStartAi: async (...args) => checked.push(args.at(-1)) },
  });
  const runtime = Object.assign(Object.create(LiaoranTaskAgent.prototype), {
    turnDb: {}, turnMeta: { taskId: "task", aiMode: "low" },
  });
  const first = await runtime.beforeStep();
  energy = "high";
  assert.equal((await runtime.beforeStep()).model.modelId, "high");
  assert.equal(first.model.modelId, "low");
  energy = null;
  assert.equal((await runtime.beforeStep()).model.modelId, "low");
  assert.deepEqual(checked, ["high", "low"]);
});
